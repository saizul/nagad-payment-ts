import { describe, expect, it } from 'vitest';
import { caught } from './helpers/caught.js';
import { NagadClient } from '../src/client.js';
import { BASE_URLS } from '../src/constants.js';
import {
  NagadApiError,
  NagadConfigError,
  NagadCryptoError,
  NagadMismatchError,
  NagadResponseError,
  NagadSignatureError,
  NagadValidationError,
} from '../src/errors.js';
import { FIXED_NOW, makeClient } from './helpers/client.js';
import { CALLBACK_URL, CLIENT_IP, MERCHANT_ID, MERCHANT_NUMBER, json, sealedResponse } from './helpers/fake-nagad.js';
import { bareBody, testKeys } from './helpers/keys.js';

const keys = testKeys();
const base = {
  merchantId: MERCHANT_ID,
  merchantPrivateKey: keys.merchant.privatePem,
  nagadPublicKey: keys.nagad.publicPem,
};

describe('configuration', () => {
  it('defaults to the sandbox base URL', () => {
    const c = new NagadClient(base);
    expect(c.environment).toBe('sandbox');
    expect(c.baseUrl).toBe(BASE_URLS.sandbox);
  });

  it('selects live, or a custom base URL without a trailing slash', () => {
    expect(new NagadClient({ ...base, environment: 'live' }).baseUrl).toBe('https://api.mynagad.com/api/dfs');
    const custom = new NagadClient({ ...base, baseUrl: 'https://pg.example.com/api/dfs/' });
    expect(custom.environment).toBe('custom');
    expect(custom.baseUrl).toBe('https://pg.example.com/api/dfs');
  });

  it('accepts bare base64 keys as issued by the portal', () => {
    expect(
      () =>
        new NagadClient({
          ...base,
          merchantPrivateKey: bareBody(keys.merchant.privatePem),
          nagadPublicKey: bareBody(keys.nagad.publicPem),
        }),
    ).not.toThrow();
  });

  it.each([
    [{ merchantId: '' }, /merchantId/],
    [{ merchantId: 'abc' }, /digits/],
    [{ merchantPrivateKey: undefined }, /merchantPrivateKey/],
    [{ nagadPublicKey: 'junk' }, /nagadPublicKey/],
    [{ environment: 'prod' }, /environment/],
    [{ clientIp: '::1' }, /IPv4/],
    [{ clientType: 'TV' }, /clientType/],
    [{ responseSignatures: 'maybe' }, /responseSignatures/],
    [{ environment: 'live', callbackUrl: 'http://shop.example.com/cb' }, /https/],
  ])('rejects bad option %o', (override, message) => {
    expect(() => new NagadClient({ ...base, ...(override as object) } as never)).toThrow(NagadConfigError);
    expect(() => new NagadClient({ ...base, ...(override as object) } as never)).toThrow(message);
  });
});

describe('initialize', () => {
  it('sends the encrypted, signed payload the gateway expects', async () => {
    const { client, gw } = makeClient({}, { randomBytes: (n) => Buffer.alloc(n, 0x11) });
    const result = await client.initialize({ orderId: 'ORD1001' });
    const call = gw.calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.url).toBe(`${BASE_URLS.sandbox}/check-out/initialize/${MERCHANT_ID}/ORD1001`);
    expect(call.headers['x-km-api-version']).toBe('v-0.2.0');
    expect(call.headers['x-km-ip-v4']).toBe(CLIENT_IP);
    expect(call.headers['x-km-client-type']).toBe('PC_WEB');
    expect(call.body).toMatchObject({ accountNumber: MERCHANT_NUMBER, dateTime: '20261129101500' });
    expect(call.signatureValid).toBe(true);
    expect(call.sensitive).toEqual({
      merchantId: MERCHANT_ID,
      datetime: '20261129101500',
      orderId: 'ORD1001',
      challenge: '11'.repeat(20),
    });
    expect(result).toMatchObject({
      orderId: 'ORD1001',
      paymentReferenceId: gw.state.paymentReferenceId,
      challenge: gw.state.serverChallenge,
      acceptDateTime: '20261129101500',
      dateTime: '20261129101500',
    });
  });

  it('omits accountNumber when no merchant number is configured', async () => {
    const { client, gw } = makeClient({}, { merchantNumber: undefined });
    await client.initialize({ orderId: 'ORD1' });
    expect(gw.calls[0]!.body).not.toHaveProperty('accountNumber');
  });

  it('per-call ip and clientType override the defaults', async () => {
    const { client, gw } = makeClient();
    await client.initialize({ orderId: 'ORD1', ip: '198.51.100.7', clientType: 'MOBILE_WEB' });
    expect(gw.calls[0]!.headers['x-km-ip-v4']).toBe('198.51.100.7');
    expect(gw.calls[0]!.headers['x-km-client-type']).toBe('MOBILE_WEB');
  });

  it('requires an IP before sending anything', async () => {
    const { client, gw } = makeClient({}, { clientIp: undefined });
    await expect(client.initialize({ orderId: 'ORD1' })).rejects.toThrow(/X-KM-IP-V4/);
    await expect(client.initialize({ orderId: 'ORD1', ip: '::1' })).rejects.toThrow(NagadValidationError);
    expect(gw.calls).toHaveLength(0);
  });

  it('validates the order id before sending', async () => {
    const { client, gw } = makeClient();
    await expect(client.initialize({ orderId: 'ORD_1' })).rejects.toBeInstanceOf(NagadValidationError);
    expect(gw.calls).toHaveLength(0);
  });

  it('throws NagadSignatureError when the response signature is wrong (strict)', async () => {
    const { client } = makeClient({ badSignature: true });
    await expect(client.initialize({ orderId: 'ORD1' })).rejects.toBeInstanceOf(NagadSignatureError);
  });

  it('logs and continues when responseSignatures is "warn"', async () => {
    const { client, logs } = makeClient({ badSignature: true }, { responseSignatures: 'warn' });
    await expect(client.initialize({ orderId: 'ORD1' })).resolves.toHaveProperty('paymentReferenceId');
    expect(logs).toContainEqual(expect.objectContaining({ event: 'signature', code: 'INVALID_SIGNATURE' }));
  });

  it('skips the check when responseSignatures is "off"', async () => {
    const { client } = makeClient({ script: [json({ sensitiveData: sealedResponse({ paymentReferenceId: 'R', challenge: 'C' }).sensitiveData })] }, { responseSignatures: 'off' });
    await expect(client.initialize({ orderId: 'ORD1' })).resolves.toMatchObject({ paymentReferenceId: 'R', challenge: 'C' });
  });

  it('surfaces gateway errors as NagadApiError', async () => {
    const { client } = makeClient({ script: [json({ reason: '16_0006_083', message: 'Duplicate Order ID in same day' })] });
    const error = await caught(client.initialize({ orderId: 'ORD1' }));
    expect(error).toBeInstanceOf(NagadApiError);
    expect(error.code).toBe('16_0006_083');
    expect(error.operation).toBe('initialize');
  });

  it('rejects responses without sensitiveData or with missing fields', async () => {
    const a = makeClient({ script: [json({ status: 'ok' })] });
    await expect(a.client.initialize({ orderId: 'ORD1' })).rejects.toBeInstanceOf(NagadResponseError);
    const b = makeClient({ script: [json(sealedResponse({ challenge: 'C' }))] });
    await expect(b.client.initialize({ orderId: 'ORD1' })).rejects.toThrow(/paymentReferenceId/);
  });

  it('reports a wrong merchant key as a crypto error, not a JSON crash', async () => {
    const { client } = makeClient({}, { merchantPrivateKey: keys.other.privatePem, responseSignatures: 'off' });
    // The fake gateway still verifies the request signature with the real merchant key.
    const error = await caught(client.initialize({ orderId: 'ORD1' }));
    expect(error).toBeInstanceOf(NagadApiError);
    const c2 = makeClient(
      { script: [json(sealedResponse({ paymentReferenceId: 'R', challenge: 'C' }))] },
      { merchantPrivateKey: keys.other.privatePem, responseSignatures: 'off' },
    );
    await expect(c2.client.initialize({ orderId: 'ORD1' })).rejects.toBeInstanceOf(NagadCryptoError);
  });

  it('does not retry initialize on a network error', async () => {
    const { client, gw } = makeClient({ script: [new TypeError('fetch failed')] });
    await expect(client.initialize({ orderId: 'ORD1' })).rejects.toThrow(/network/);
    expect(gw.calls).toHaveLength(1);
  });
});

describe('complete', () => {
  it('sends amount, currency 050 and the server challenge', async () => {
    const { client, gw } = makeClient();
    const init = await client.initialize({ orderId: 'ORD1001' });
    const done = await client.complete({
      paymentReferenceId: init.paymentReferenceId,
      orderId: 'ORD1001',
      amount: 250,
      challenge: init.challenge,
      additionalMerchantInfo: { serviceName: 'Demo Shop' },
    });
    const call = gw.calls[1]!;
    expect(call.url).toBe(`${BASE_URLS.sandbox}/check-out/complete/${encodeURIComponent(init.paymentReferenceId)}`);
    expect(call.sensitive).toEqual({
      merchantId: MERCHANT_ID,
      orderId: 'ORD1001',
      currencyCode: '050',
      amount: '250.00',
      challenge: gw.state.serverChallenge,
    });
    expect(call.body).toMatchObject({ merchantCallbackURL: CALLBACK_URL, additionalMerchantInfo: { serviceName: 'Demo Shop' } });
    expect(done.callBackUrl).toMatch(/^http:\/\/sandbox\.mynagad\.com:10060\/check-out\//);
  });

  it('throws when the gateway answers without Success', async () => {
    const { client } = makeClient({ script: [json({ status: 'Failed', message: 'Order expired' })] });
    const error = await caught(client.complete({ paymentReferenceId: 'R', orderId: 'ORD1', amount: 1, challenge: 'C' }));
    expect(error).toBeInstanceOf(NagadApiError);
    expect(error.code).toBe('COMPLETE_FAILED');
    expect(error.apiMessage).toBe('Order expired');
  });

  it('requires a callback URL and a plain-object additionalMerchantInfo', async () => {
    const { client } = makeClient({}, { callbackUrl: undefined });
    await expect(client.complete({ paymentReferenceId: 'R', orderId: 'O1', amount: 1, challenge: 'C' })).rejects.toThrow(/callbackUrl/);
    await expect(
      client.complete({
        paymentReferenceId: 'R',
        orderId: 'O1',
        amount: 1,
        challenge: 'C',
        callbackUrl: CALLBACK_URL,
        additionalMerchantInfo: [] as never,
      }),
    ).rejects.toThrow(/plain object/);
  });
});

describe('createPayment', () => {
  it('runs initialize and complete and returns the redirect URL', async () => {
    const { client, gw } = makeClient();
    const result = await client.createPayment({ orderId: 'ORD1001', amount: '250' });
    expect(gw.calls.map((c) => c.path.replace(/^.*\/api\/dfs/, '').split('/').slice(0, 3).join('/'))).toEqual([
      '/check-out/initialize',
      '/check-out/complete',
    ]);
    expect(result).toEqual({
      redirectUrl: 'http://sandbox.mynagad.com:10060/check-out/MDYyODAwNTcyNTYxNi42ODMw',
      paymentReferenceId: gw.state.paymentReferenceId,
      orderId: 'ORD1001',
      amount: '250.00',
    });
  });

  it('validates amount and callback before calling Nagad', async () => {
    const { client, gw } = makeClient({}, { callbackUrl: undefined });
    await expect(client.createPayment({ orderId: 'ORD1', amount: -1 })).rejects.toBeInstanceOf(NagadValidationError);
    await expect(client.createPayment({ orderId: 'ORD1', amount: 1 })).rejects.toThrow(/callbackUrl/);
    expect(gw.calls).toHaveLength(0);
  });

  it('requires https callback URLs in live mode', async () => {
    const { client, gw } = makeClient({}, { environment: 'live', callbackUrl: undefined });
    await expect(client.createPayment({ orderId: 'ORD1', amount: 1, callbackUrl: 'http://shop.example.com/cb' })).rejects.toThrow(/https/);
    expect(gw.calls).toHaveLength(0);
  });
});

describe('verifyPayment', () => {
  it('GETs the verify endpoint and returns the record', async () => {
    const { client, gw } = makeClient();
    const payment = await client.verifyPayment('REF/1=');
    expect(gw.calls[0]!.method).toBe('GET');
    expect(gw.calls[0]!.url).toBe(`${BASE_URLS.sandbox}/verify/payment/REF%2F1%3D`);
    expect(payment.status).toBe('Success');
    expect(payment.amount).toBe('250.00');
  });

  it('retries on a network error', async () => {
    const { client, gw, sleeps } = makeClient({ script: [new TypeError('fetch failed')] });
    await expect(client.verifyPayment('R')).resolves.toHaveProperty('status', 'Success');
    expect(gw.calls).toHaveLength(2);
    expect(sleeps).toHaveLength(1);
  });

  it('rejects a body without status', async () => {
    const { client } = makeClient({ script: [json({ orderId: 'X' })] });
    await expect(client.verifyPayment('R')).rejects.toBeInstanceOf(NagadResponseError);
  });
});

describe('confirmPayment', () => {
  const callback = (q: Record<string, string>) => new URLSearchParams({ payment_ref_id: 'MDYyODAwNTcyNTYxNi42ODMwMDIwMDcxMDQyMjUuT1JEMTAwMQ==', order_id: 'ORD1001', ...q });

  it('returns paid when Verify says Success and the checks pass', async () => {
    const { client } = makeClient();
    const r = await client.confirmPayment(callback({ status: 'Success' }), { expectedAmount: 250, expectedOrderId: 'ORD1001' });
    expect(r.paid).toBe(true);
    expect(r.callback.orderId).toBe('ORD1001');
  });

  it('trusts Verify over a forged Success callback', async () => {
    const { client } = makeClient({ payment: { status: 'Aborted' } });
    const r = await client.confirmPayment(callback({ status: 'Success', status_code: '00_0000_000' }));
    expect(r.paid).toBe(false);
    expect(r.status).toBe('Aborted');
  });

  it('accepts amounts that differ only in formatting', async () => {
    const { client } = makeClient({ payment: { amount: '250' } });
    await expect(client.confirmPayment(callback({}), { expectedAmount: '250.00' })).resolves.toHaveProperty('paid', true);
  });

  it('throws NagadMismatchError on a different amount', async () => {
    const { client } = makeClient({ payment: { amount: '25.00' } });
    const error = await caught(client.confirmPayment(callback({}), { expectedAmount: 250 }));
    expect(error).toBeInstanceOf(NagadMismatchError);
    expect(error.code).toBe('AMOUNT_MISMATCH');
    expect(error.expected).toBe('250.00');
    expect(error.actual).toBe('25.00');
  });

  it('throws on a different order id, merchant id or payment ref', async () => {
    const a = makeClient();
    await expect(a.client.confirmPayment(callback({}), { expectedOrderId: 'ORD9' })).rejects.toMatchObject({ code: 'ORDER_ID_MISMATCH' });
    const b = makeClient();
    await expect(b.client.confirmPayment(callback({ order_id: 'ORD2' }))).rejects.toMatchObject({ field: 'orderId' });
    const c = makeClient({ payment: { merchantId: '999' } });
    await expect(c.client.confirmPayment(callback({}))).rejects.toMatchObject({ code: 'MERCHANT_ID_MISMATCH' });
    const d = makeClient({ payment: { paymentRefId: 'OTHER' } });
    await expect(d.client.confirmPayment(callback({}))).rejects.toMatchObject({ code: 'PAYMENT_REF_ID_MISMATCH' });
  });

  it('redacts wallet numbers in mismatch errors', async () => {
    const { client } = makeClient({ payment: { amount: '1.00', merchantMobileNo: '01712345575' } });
    const error = await caught(client.confirmPayment(callback({}), { expectedAmount: 2 }));
    expect(JSON.stringify(error.raw)).not.toContain('01712345575');
  });

  it('throws on a callback without payment_ref_id before calling Nagad', async () => {
    const { client, gw } = makeClient();
    await expect(client.confirmPayment('status=Success')).rejects.toBeInstanceOf(NagadValidationError);
    expect(gw.calls).toHaveLength(0);
  });
});

describe('refund (experimental)', () => {
  const REF = 'MDYyODAwNTcyNTYxNi42ODMwMDIwMDcxMDQyMjUuT1JEMTAwMQ==';

  it('dry run builds the request from Verify Payment and sends nothing else', async () => {
    const { client, gw } = makeClient();
    const r = await client.refund({ paymentRefId: REF, amount: 100, referenceNo: 'RF1001', dryRun: true });
    expect(r.dryRun).toBe(true);
    expect(gw.calls).toHaveLength(1);
    expect(gw.calls[0]!.method).toBe('GET');
    expect(r.request.path).toBe(`/purchase/cancel?paymentRefId=${encodeURIComponent(REF)}&orderId=ORD1001`);
    expect(r.request.payload).toEqual({
      merchantId: MERCHANT_ID,
      originalRequestDate: '20261129',
      originalAmount: '250.00',
      cancelAmount: '100.00',
      referenceNo: 'RF1001',
      referenceMessage: 'Requested for refund',
    });
  });

  it('sends sensitiveDataCancelRequest and decrypts the response', async () => {
    const { client, gw } = makeClient();
    const r = await client.refund({ paymentRefId: REF, referenceNo: 'RF1002' });
    expect(r.dryRun).toBe(false);
    const call = gw.calls[1]!;
    expect(call.method).toBe('POST');
    expect(call.body).toHaveProperty('sensitiveDataCancelRequest');
    expect(call.signatureValid).toBe(true);
    expect(call.sensitive).toMatchObject({ cancelAmount: '250.00', referenceNo: 'RF1002' });
    if (!r.dryRun) expect(r.data).toMatchObject({ status: 'Success', refundRefNo: 'RF123' });
  });

  it('blocks a second refund with the same referenceNo', async () => {
    const { client } = makeClient();
    await client.refund({ paymentRefId: REF, amount: 10, referenceNo: 'RF2000' });
    await expect(client.refund({ paymentRefId: REF, amount: 10, referenceNo: 'RF2000' })).rejects.toMatchObject({ code: 'DUPLICATE_REFUND' });
  });

  it('releases the guard after a definite API rejection, keeps it after a network error', async () => {
    const { gw } = makeClient();
    let mode: 'reject' | 'network' | 'ok' = 'reject';
    const client = new NagadClient({
      ...base,
      clientIp: CLIENT_IP,
      now: () => FIXED_NOW,
      fetch: async (url, init) => {
        if (init?.method === 'POST' && mode === 'reject') return json({ reason: 'R1', message: 'Rejected' });
        if (init?.method === 'POST' && mode === 'network') throw new TypeError('socket hang up');
        return gw.fetch(url, init);
      },
    });
    await expect(client.refund({ paymentRefId: REF, referenceNo: 'RF4' })).rejects.toBeInstanceOf(NagadApiError);
    // Rejected: the guard was released, so the corrected retry is sent.
    mode = 'network';
    await expect(client.refund({ paymentRefId: REF, referenceNo: 'RF4' })).rejects.toThrow(/network/);
    // Outcome unknown: the guard stays, so a blind retry is refused.
    mode = 'ok';
    await expect(client.refund({ paymentRefId: REF, referenceNo: 'RF4' })).rejects.toMatchObject({ code: 'DUPLICATE_REFUND' });
  });

  it('never retries the refund POST', async () => {
    const { gw } = makeClient();
    let posts = 0;
    const client = new NagadClient({
      ...base,
      clientIp: CLIENT_IP,
      now: () => FIXED_NOW,
      sleep: async () => {},
      fetch: async (url, init) => {
        if (init?.method === 'POST') {
          posts++;
          return new Response('busy', { status: 503 });
        }
        return gw.fetch(url, init);
      },
    });
    await expect(client.refund({ paymentRefId: REF, referenceNo: 'RF5' })).rejects.toBeInstanceOf(NagadResponseError);
    expect(posts).toBe(1);
  });

  it('refuses refunds above the paid amount or for unpaid payments', async () => {
    const a = makeClient();
    await expect(a.client.refund({ paymentRefId: REF, amount: 251, dryRun: true })).rejects.toThrow(/larger/);
    const b = makeClient({ payment: { status: 'Aborted' } });
    await expect(b.client.refund({ paymentRefId: REF, dryRun: true })).rejects.toThrow(/Aborted/);
  });

  it('validates referenceNo and referenceMessage', async () => {
    const { client } = makeClient();
    await expect(client.refund({ paymentRefId: REF, referenceNo: 'RF-1', dryRun: true })).rejects.toThrow(/letters/);
    await expect(client.refund({ paymentRefId: REF, referenceMessage: '<b>', dryRun: true })).rejects.toThrow(/plain text/);
  });

  it('generates an alphanumeric referenceNo when none is given', async () => {
    const { client } = makeClient();
    const r = await client.refund({ paymentRefId: REF, dryRun: true });
    expect(r.request.payload.referenceNo).toMatch(/^[A-Z0-9]{10}$/);
  });
});
