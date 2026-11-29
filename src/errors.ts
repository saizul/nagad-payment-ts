import { describeErrorCode } from './error-codes.js';
import type { NagadOperation } from './constants.js';

export interface NagadErrorOptions {
  code?: string;
  operation?: NagadOperation;
  httpStatus?: number;
  cause?: unknown;
  raw?: unknown;
}

/** Base class for everything this SDK throws. */
export class NagadError extends Error {
  /** Nagad `reason` code (for example `16_0006_083`) or an SDK code such as `NETWORK_ERROR`. */
  readonly code: string;
  readonly operation: NagadOperation | undefined;
  readonly httpStatus: number | undefined;
  /** Response body as received, with encrypted blobs and signatures redacted. */
  readonly raw: unknown;

  constructor(message: string, options: NagadErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code ?? 'NAGAD_ERROR';
    this.operation = options.operation;
    this.httpStatus = options.httpStatus;
    this.raw = options.raw;
  }

  /** True when retrying the same call may succeed. */
  get retryable(): boolean {
    return false;
  }
}

export interface NagadApiErrorOptions extends NagadErrorOptions {
  /** Human readable message from Nagad (`message`). */
  apiMessage: string;
  /** Developer detail from Nagad (`devMessage`), when present. */
  devMessage?: string | undefined;
}

/** Nagad answered, and the answer was a failure (a body with `reason`, or a non-success `status`). */
export class NagadApiError extends NagadError {
  readonly apiMessage: string;
  readonly devMessage: string | undefined;
  /** Community-sourced hint for this code; see `KNOWN_ERROR_CODES`. */
  readonly hint: string;

  constructor(options: NagadApiErrorOptions) {
    super(
      `Nagad ${options.operation ?? 'API'} failed: ${options.apiMessage} (${options.code ?? 'unknown'})`,
      options,
    );
    this.apiMessage = options.apiMessage;
    this.devMessage = options.devMessage;
    this.hint = describeErrorCode(options.code).hint;
  }

  override get retryable(): boolean {
    if (this.httpStatus !== undefined && [502, 503, 504].includes(this.httpStatus)) return true;
    return describeErrorCode(this.code).retryable;
  }
}

/** Input rejected by the SDK before any request was sent. */
export class NagadValidationError extends NagadError {
  readonly field: string;
  constructor(field: string, message: string) {
    super(`${field}: ${message}`, { code: 'VALIDATION_ERROR' });
    this.field = field;
  }
}

/** Invalid client configuration (missing merchant id, unreadable key...). */
export class NagadConfigError extends NagadError {
  constructor(message: string, cause?: unknown) {
    super(message, { code: 'CONFIG_ERROR', cause });
  }
}

/** The request never produced an HTTP response (DNS, TCP reset, TLS...). */
export class NagadNetworkError extends NagadError {
  override get retryable(): boolean {
    return true;
  }
}

/** No response within the configured timeout. The outcome on Nagad's side is unknown. */
export class NagadTimeoutError extends NagadNetworkError {}

/** A non-JSON, empty or otherwise unreadable response. */
export class NagadResponseError extends NagadError {
  override get retryable(): boolean {
    return this.httpStatus !== undefined && this.httpStatus >= 500;
  }
}

/** Encrypting, decrypting or signing failed (wrong key, wrong key format, oversized payload). */
export class NagadCryptoError extends NagadError {
  constructor(message: string, options: NagadErrorOptions = {}) {
    super(message, { code: 'CRYPTO_ERROR', ...options });
  }
}

/** The signature on a Nagad response did not verify with the configured Nagad public key. */
export class NagadSignatureError extends NagadError {
  constructor(operation: NagadOperation, raw?: unknown) {
    super(
      `Nagad ${operation} response signature did not verify with the configured Nagad public key`,
      { code: 'INVALID_SIGNATURE', operation, raw },
    );
  }
}

/** Nagad reported a different amount, order or merchant from the one you expected. Do not fulfil the order. */
export class NagadMismatchError extends NagadError {
  readonly field: 'amount' | 'orderId' | 'merchantId' | 'paymentRefId';
  readonly expected: string;
  readonly actual: string | undefined;
  constructor(
    field: NagadMismatchError['field'],
    expected: string,
    actual: string | undefined,
    raw?: unknown,
  ) {
    super(`Nagad reported ${field} ${actual ?? 'none'}, expected ${expected}`, {
      code: `${field.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}_MISMATCH`,
      operation: 'verifyPayment',
      raw,
    });
    this.field = field;
    this.expected = expected;
    this.actual = actual;
  }
}

/** A refund with this reference was already sent (or is in flight) from this store. */
export class NagadDuplicateRefundError extends NagadError {
  readonly referenceNo: string;
  constructor(referenceNo: string) {
    super(`A refund with referenceNo ${referenceNo} has already been sent`, {
      code: 'DUPLICATE_REFUND',
      operation: 'refund',
    });
    this.referenceNo = referenceNo;
  }
}

export function isNagadError(error: unknown): error is NagadError {
  return error instanceof NagadError;
}
