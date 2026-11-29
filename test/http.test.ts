import { describe, expect, it } from 'vitest';
import { caught } from './helpers/caught.js';
import {
  NagadApiError,
  NagadError,
  NagadNetworkError,
  NagadResponseError,
  NagadTimeoutError,
  isNagadError,
} from '../src/errors.js';
import { HttpClient, type FetchLike, type LogEntry } from '../src/http.js';
import { describeErrorCode } from '../src/error-codes.js';
import { json } from './helpers/fake-nagad.js';

function client(responses: Array<Response | Error>, extra: Partial<ConstructorParameters<typeof HttpClient>[0]> = {}) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const sleeps: number[] = [];
  const logs: LogEntry[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('no scripted response');
    if (next instanceof Error) throw next;
    return next;
  };
  const http = new HttpClient({
    baseUrl: 'https://gw.example.com/api/dfs/',
    headers: () => ({ 'X-KM-Api-Version': 'v-0.2.0' }),
    fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 1,
    logger: (e) => logs.push(e),
    ...extra,
  });
  return { http, calls, sleeps, logs };
}

describe('HttpClient', () => {
  it('sends JSON with the X-KM headers and trims the base URL slash', async () => {
    const { http, calls } = client([json({ ok: true })]);
    await http.request({ operation: 'initialize', method: 'POST', path: '/check-out/x', body: { a: 1 }, headers: { 'X-KM-IP-V4': '1.2.3.4' } });
    const call = calls[0]!;
    expect(call.url).toBe('https://gw.example.com/api/dfs/check-out/x');
    const headers = call.init?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-KM-Api-Version']).toBe('v-0.2.0');
    expect(headers['X-KM-IP-V4']).toBe('1.2.3.4');
    expect(call.init?.body).toBe('{"a":1}');
  });

  it('GET requests carry no body', async () => {
    const { http, calls } = client([json({ status: 'Success' })]);
    await http.request({ operation: 'verifyPayment', method: 'GET', path: '/verify/payment/R' });
    expect(calls[0]!.init?.body).toBeUndefined();
    expect(calls[0]!.init?.method).toBe('GET');
  });

  it('maps a { reason, message } body to NagadApiError with a hint', async () => {
    const { http } = client([json({ reason: '16_0006_083', message: 'Duplicate Order ID' })]);
    const error = await caught(http.request({ operation: 'initialize', method: 'POST', path: '/x' }));
    expect(error).toBeInstanceOf(NagadApiError);
    expect(error.code).toBe('16_0006_083');
    expect(error.apiMessage).toBe('Duplicate Order ID');
    expect(error.hint).toMatch(/unique/);
    expect(error.retryable).toBe(false);
    expect(isNagadError(error)).toBe(true);
  });

  it('uses devMessage when present', async () => {
    const { http } = client([json({ reason: 'X1', devMessage: 'header missing' }, 400)]);
    const error = await caught(http.request({ operation: 'initialize', method: 'POST', path: '/x' }));
    expect(error.devMessage).toBe('header missing');
    expect(error.httpStatus).toBe(400);
  });

  it('retries verifyPayment on network errors with backoff', async () => {
    const { http, calls, sleeps } = client([new TypeError('fetch failed'), new TypeError('fetch failed'), json({ status: 'Success' })]);
    await expect(http.request({ operation: 'verifyPayment', method: 'GET', path: '/v' })).resolves.toEqual({ status: 'Success' });
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([500, 1000]);
  });

  it('retries verifyPayment on 503 and gives up after the configured retries', async () => {
    const { http, calls } = client([new Response('busy', { status: 503 }), new Response('busy', { status: 503 }), new Response('busy', { status: 503 })]);
    const error = await caught(http.request({ operation: 'verifyPayment', method: 'GET', path: '/v' }));
    expect(error).toBeInstanceOf(NagadResponseError);
    expect(error.retryable).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it.each(['initialize', 'complete', 'refund'] as const)('never retries %s by default', async (operation) => {
    const { http, calls } = client([new TypeError('socket hang up'), json({})]);
    await expect(http.request({ operation, method: 'POST', path: '/x' })).rejects.toBeInstanceOf(NagadNetworkError);
    expect(calls).toHaveLength(1);
  });

  it('per-request retry override wins', async () => {
    const { http, calls } = client([new TypeError('x'), json({ ok: 1 })]);
    await http.request({ operation: 'initialize', method: 'POST', path: '/x', retry: true });
    expect(calls).toHaveLength(2);
    const second = client([new TypeError('x'), json({ ok: 1 })]);
    await expect(second.http.request({ operation: 'verifyPayment', method: 'GET', path: '/v', retry: false })).rejects.toThrow();
    expect(second.calls).toHaveLength(1);
  });

  it('does not retry API errors', async () => {
    const { http, calls } = client([json({ reason: '16_0006_068', message: 'Invalid Order Id' }), json({})]);
    await expect(http.request({ operation: 'verifyPayment', method: 'GET', path: '/v' })).rejects.toBeInstanceOf(NagadApiError);
    expect(calls).toHaveLength(1);
  });

  it('times out with NagadTimeoutError', async () => {
    const fetch: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    const http = new HttpClient({ baseUrl: 'https://gw.example.com', headers: () => ({}), fetch, timeoutMs: 10 });
    const error = await caught(http.request({ operation: 'complete', method: 'POST', path: '/x' }));
    expect(error).toBeInstanceOf(NagadTimeoutError);
    expect(error.code).toBe('TIMEOUT');
  });

  it('reports a caller abort as ABORTED, not a timeout', async () => {
    const controller = new AbortController();
    controller.abort();
    const { http, calls } = client([json({})]);
    const error = await caught(http.request({ operation: 'verifyPayment', method: 'GET', path: '/v', signal: controller.signal }));
    expect(error).toBeInstanceOf(NagadError);
    expect(error.code).toBe('ABORTED');
    expect(calls).toHaveLength(0);
  });

  it('rejects non-JSON and empty bodies', async () => {
    const a = client([new Response('<html>502</html>', { status: 200 })]);
    const e1 = await caught(a.http.request({ operation: 'initialize', method: 'POST', path: '/x' }));
    expect(e1).toBeInstanceOf(NagadResponseError);
    expect(e1.code).toBe('INVALID_RESPONSE');
    const b = client([new Response('', { status: 500 })]);
    const e2 = await caught(b.http.request({ operation: 'initialize', method: 'POST', path: '/x' }));
    expect(e2.code).toBe('HTTP_500');
    expect(e2.message).toMatch(/empty/);
  });

  it('rejects a JSON body on a non-2xx status without reason', async () => {
    const { http } = client([json({ status: 'error' }, 500)]);
    const error = await caught(http.request({ operation: 'initialize', method: 'POST', path: '/x' }));
    expect(error).toBeInstanceOf(NagadResponseError);
    expect(error.code).toBe('HTTP_500');
  });

  it('logs without bodies or query strings and survives a throwing logger', async () => {
    const { http, logs } = client([json({ ok: 1 })]);
    await http.request({ operation: 'refund', method: 'POST', path: '/purchase/cancel?paymentRefId=SECRETREF', body: { sensitiveDataCancelRequest: 'BLOB' } });
    const text = JSON.stringify(logs);
    expect(text).not.toContain('SECRETREF');
    expect(text).not.toContain('BLOB');
    expect(logs[0]).toMatchObject({ event: 'request', path: '/purchase/cancel' });
    const bad = new HttpClient({
      baseUrl: 'https://gw.example.com',
      headers: () => ({}),
      fetch: async () => json({ ok: 1 }),
      logger: () => {
        throw new Error('logger down');
      },
    });
    await expect(bad.request({ operation: 'verifyPayment', method: 'GET', path: '/v' })).resolves.toEqual({ ok: 1 });
  });

  it('caps backoff at maxDelayMs and applies jitter', () => {
    const http = new HttpClient({ baseUrl: 'x', headers: () => ({}), fetch: async () => json({}), random: () => 0, retry: { maxDelayMs: 1000 } });
    expect(http.backoffDelay(1)).toBe(250);
    expect(http.backoffDelay(10)).toBe(500);
  });

  it('describeErrorCode falls back for unknown codes', () => {
    expect(describeErrorCode('99_9999_999').description).toMatch(/Unknown/);
    expect(describeErrorCode(undefined).retryable).toBe(false);
  });
});
