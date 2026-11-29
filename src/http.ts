import { DEFAULT_TIMEOUT_MS, type NagadOperation } from './constants.js';
import {
  NagadApiError,
  NagadError,
  NagadNetworkError,
  NagadResponseError,
  NagadTimeoutError,
} from './errors.js';
import { redact } from './redact.js';

/** Minimal fetch signature; `globalThis.fetch` satisfies it. Inject a mock in tests. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface RetryOptions {
  /** Retries after the first attempt. 0 disables retrying. Default 2. */
  retries: number;
  /** First backoff delay in ms. Default 500. */
  baseDelayMs: number;
  /** Upper bound for a single delay in ms. Default 8000. */
  maxDelayMs: number;
  /** Growth factor. Default 2. */
  factor: number;
  /** Randomize each delay within [50%, 100%]. Default true. */
  jitter: boolean;
  /** Also retry HTTP 502/503/504 on retryable operations. Default true. */
  retryOnGatewayErrors: boolean;
}

export const DEFAULT_RETRY: Readonly<RetryOptions> = Object.freeze({
  retries: 2,
  baseDelayMs: 500,
  maxDelayMs: 8000,
  factor: 2,
  jitter: true,
  retryOnGatewayErrors: true,
});

/**
 * Operations retried by default. Only the read-only Verify Payment is safe to
 * repeat. Initialize is not retried because a request that timed out may have
 * registered the order id, and the retry would fail as a duplicate
 * (`16_0006_083`). Complete and Refund are never retried blindly.
 */
export const RETRYABLE_OPERATIONS: ReadonlySet<NagadOperation> = new Set(['verifyPayment']);

export interface LogEntry {
  level: 'debug' | 'warn' | 'error';
  event: 'request' | 'response' | 'retry' | 'error' | 'signature';
  operation: NagadOperation;
  attempt: number;
  method?: 'GET' | 'POST';
  /** Path without host or query string. */
  path?: string;
  status?: number;
  durationMs?: number;
  delayMs?: number;
  code?: string;
  message?: string;
}

export type Logger = (entry: LogEntry) => void;

export interface HttpClientOptions {
  baseUrl: string;
  headers: () => Record<string, string>;
  fetch?: FetchLike;
  timeoutMs?: number;
  retry?: Partial<RetryOptions>;
  logger?: Logger;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

export interface RequestSpec {
  operation: NagadOperation;
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  /** Overrides the default retry decision for this request. */
  retry?: boolean;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function asString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

/** True when a Nagad body carries the failure shape `{ reason, message, devMessage? }`. */
export function isErrorBody(body: unknown): body is { reason?: unknown; message?: unknown; devMessage?: unknown } {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  return asString(b.reason) !== undefined || asString(b.devMessage) !== undefined;
}

export function toApiError(body: unknown, operation: NagadOperation, httpStatus: number): NagadApiError {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  return new NagadApiError({
    code: asString(b.reason) ?? `HTTP_${httpStatus}`,
    apiMessage: asString(b.message) ?? asString(b.devMessage) ?? `HTTP ${httpStatus}`,
    devMessage: asString(b.devMessage),
    operation,
    httpStatus,
    raw: redact(body),
  });
}

export class HttpClient {
  readonly baseUrl: string;
  private readonly headers: () => Record<string, string>;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly retry: RetryOptions;
  private readonly logger: Logger | undefined;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly now: () => number;

  constructor(options: HttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.headers = options.headers;
    const f = options.fetch ?? (globalThis.fetch as FetchLike | undefined);
    if (!f) throw new NagadError('No fetch implementation available; pass options.fetch');
    this.fetchImpl = f;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.retry = { ...DEFAULT_RETRY, ...options.retry };
    this.logger = options.logger;
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? Date.now;
  }

  /** Backoff before retry number `attempt` (1-based). */
  backoffDelay(attempt: number): number {
    const exp = Math.min(this.retry.maxDelayMs, this.retry.baseDelayMs * this.retry.factor ** (attempt - 1));
    return Math.round(this.retry.jitter ? exp * (0.5 + this.random() * 0.5) : exp);
  }

  private canRetry(spec: RequestSpec): boolean {
    if (spec.retry !== undefined) return spec.retry;
    return RETRYABLE_OPERATIONS.has(spec.operation);
  }

  /** Sends the request and returns the parsed JSON body, or throws a typed error. */
  async request<T>(spec: RequestSpec): Promise<T> {
    const maxAttempts = this.canRetry(spec) ? this.retry.retries + 1 : 1;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.once<T>(spec, attempt);
      } catch (error) {
        lastError = error;
        const transient =
          error instanceof NagadNetworkError ||
          (this.retry.retryOnGatewayErrors &&
            (error instanceof NagadResponseError || error instanceof NagadApiError) &&
            [502, 503, 504].includes(error.httpStatus ?? 0));
        if (!transient || attempt >= maxAttempts || spec.signal?.aborted) throw error;
        const delayMs = this.backoffDelay(attempt);
        this.log({
          level: 'warn',
          event: 'retry',
          operation: spec.operation,
          attempt,
          delayMs,
          message: (error as Error).message,
        });
        await this.sleep(delayMs);
      }
    }
    throw lastError;
  }

  private async once<T>(spec: RequestSpec, attempt: number): Promise<T> {
    const url = `${this.baseUrl}${spec.path}`;
    const logPath = spec.path.split('?')[0];
    const controller = new AbortController();
    const onAbort = () => controller.abort(spec.signal?.reason);
    if (spec.signal?.aborted) {
      throw new NagadError(`Nagad ${spec.operation} aborted`, { code: 'ABORTED', operation: spec.operation });
    }
    spec.signal?.addEventListener('abort', onAbort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);

    const started = this.now();
    this.log({ level: 'debug', event: 'request', operation: spec.operation, attempt, method: spec.method, path: logPath });

    let response: Response;
    let text: string;
    try {
      const init: RequestInit = {
        method: spec.method,
        headers: {
          Accept: 'application/json',
          ...(spec.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
          ...this.headers(),
          ...spec.headers,
        },
        signal: controller.signal,
      };
      if (spec.method === 'POST') init.body = JSON.stringify(spec.body ?? {});
      response = await this.fetchImpl(url, init);
      text = await response.text();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (timedOut) {
        this.log({ level: 'error', event: 'error', operation: spec.operation, attempt, code: 'TIMEOUT' });
        throw new NagadTimeoutError(`Nagad ${spec.operation} timed out after ${this.timeoutMs} ms`, {
          code: 'TIMEOUT',
          operation: spec.operation,
          cause: error,
        });
      }
      if (spec.signal?.aborted) {
        throw new NagadError(`Nagad ${spec.operation} aborted`, {
          code: 'ABORTED',
          operation: spec.operation,
          cause: error,
        });
      }
      this.log({ level: 'error', event: 'error', operation: spec.operation, attempt, code: 'NETWORK_ERROR', message });
      throw new NagadNetworkError(`Nagad ${spec.operation} network error: ${message}`, {
        code: 'NETWORK_ERROR',
        operation: spec.operation,
        cause: error,
      });
    } finally {
      clearTimeout(timer);
      spec.signal?.removeEventListener('abort', onAbort);
    }

    const durationMs = this.now() - started;
    let body: unknown;
    try {
      body = text.trim().length ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    if (body === undefined || body === null || typeof body !== 'object') {
      this.log({ level: 'error', event: 'response', operation: spec.operation, attempt, status: response.status, durationMs });
      throw new NagadResponseError(
        `Nagad ${spec.operation} returned ${text.trim().length ? 'a non-JSON' : 'an empty'} response (HTTP ${response.status})`,
        {
          code: response.ok ? 'INVALID_RESPONSE' : `HTTP_${response.status}`,
          operation: spec.operation,
          httpStatus: response.status,
          raw: text.slice(0, 300),
        },
      );
    }

    const failed = isErrorBody(body);
    const code = failed ? asString((body as Record<string, unknown>).reason) : undefined;
    this.log({
      level: failed || !response.ok ? 'warn' : 'debug',
      event: 'response',
      operation: spec.operation,
      attempt,
      status: response.status,
      durationMs,
      ...(code === undefined ? {} : { code }),
    });
    if (failed) throw toApiError(body, spec.operation, response.status);
    if (!response.ok) {
      throw new NagadResponseError(`Nagad ${spec.operation} failed with HTTP ${response.status}`, {
        code: `HTTP_${response.status}`,
        operation: spec.operation,
        httpStatus: response.status,
        raw: redact(body),
      });
    }
    return body as T;
  }

  log(entry: LogEntry): void {
    if (!this.logger) return;
    try {
      this.logger(entry);
    } catch {
      // A failing logger must never break a payment.
    }
  }
}
