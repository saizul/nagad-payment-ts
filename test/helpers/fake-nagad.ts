import { constants, createSign, createVerify, publicEncrypt } from 'node:crypto';
import { decryptFromNagad } from '../../src/crypto.js';
import type { FetchLike } from '../../src/http.js';
import { testKeys } from './keys.js';

export const MERCHANT_ID = '683002007104225';
export const MERCHANT_NUMBER = '01700000000';
export const CALLBACK_URL = 'https://shop.example.com/nagad/callback';
export const CLIENT_IP = '203.0.113.10';

export interface RecordedCall {
  method: string;
  url: string;
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | undefined;
  /** Decrypted sensitive payload, when the request carried one. */
  sensitive: Record<string, unknown> | undefined;
  /** Whether the request signature verified with the merchant public key. */
  signatureValid: boolean | undefined;
}

export type Scripted = Response | Error | ((call: RecordedCall) => Response | Promise<Response>);

export interface PaymentRecord {
  merchantId: string;
  orderId: string;
  paymentRefId: string;
  amount: string;
  status: string;
  statusCode: string;
  [key: string]: unknown;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function nagadEncrypt(plain: string): string {
  return publicEncrypt(
    { key: testKeys().merchant.publicKey, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(plain),
  ).toString('base64');
}

function nagadSign(plain: string, key = testKeys().nagad.privateKey): string {
  const s = createSign('RSA-SHA256');
  s.update(plain);
  return s.sign(key, 'base64');
}

/** Builds an encrypted + signed body the way the gateway does. */
export function sealedResponse(payload: Record<string, unknown>, opts: { badSignature?: boolean } = {}): Record<string, string> {
  const plain = JSON.stringify(payload);
  return {
    sensitiveData: nagadEncrypt(plain),
    signature: nagadSign(plain, opts.badSignature ? testKeys().other.privateKey : testKeys().nagad.privateKey),
  };
}

function openRequest(encrypted: unknown, signature: unknown): { data?: Record<string, unknown>; valid?: boolean } {
  if (typeof encrypted !== 'string') return {};
  // Uses the SDK's decryption, which falls back to the BigInt implementation on
  // Node builds that refuse RSA_PKCS1_PADDING in privateDecrypt (Node 20).
  const plain = decryptFromNagad(encrypted, testKeys().nagad.privateKey);
  const v = createVerify('RSA-SHA256');
  v.update(plain);
  const valid = typeof signature === 'string' && v.verify(testKeys().merchant.publicKey, Buffer.from(signature, 'base64'));
  return { data: JSON.parse(plain) as Record<string, unknown>, valid };
}

export interface FakeNagadOptions {
  /** Responses used before the simulated gateway logic, one per request, in order. */
  script?: Scripted[];
  payment?: Partial<PaymentRecord>;
  badSignature?: boolean;
}

/**
 * An in-memory Nagad gateway. It decrypts requests with the gateway private
 * key, checks merchant signatures, keeps the challenge, and answers with
 * encrypted, signed bodies, so the real crypto path is exercised end to end.
 */
export function fakeNagad(options: FakeNagadOptions = {}) {
  const calls: RecordedCall[] = [];
  const script = [...(options.script ?? [])];
  const state = {
    paymentReferenceId: 'MDYyODAwNTcyNTYxNi42ODMwMDIwMDcxMDQyMjUuT1JEMTAwMQ==',
    serverChallenge: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
    orders: new Map<string, string>(),
    payment: {
      merchantId: MERCHANT_ID,
      orderId: 'ORD1001',
      paymentRefId: 'MDYyODAwNTcyNTYxNi42ODMwMDIwMDcxMDQyMjUuT1JEMTAwMQ==',
      amount: '250.00',
      clientMobileNo: '016****5428',
      merchantMobileNo: MERCHANT_NUMBER,
      orderDateTime: '2026-11-29 10:15:00.0',
      issuerPaymentDateTime: '2026-11-29 10:16:30.0',
      issuerPaymentRefNo: '000ABCW',
      additionalMerchantInfo: null,
      status: 'Success',
      statusCode: '000',
      cancelIssuerDateTime: null,
      cancelIssuerRefNo: null,
      ...options.payment,
    } as PaymentRecord,
  };

  const fetch: FetchLike = async (url, init) => {
    const u = new URL(url);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    const opened = body
      ? openRequest(body.sensitiveData ?? body.sensitiveDataCancelRequest, body.signature)
      : {};
    const call: RecordedCall = {
      method: init?.method ?? 'GET',
      url,
      path: u.pathname + u.search,
      headers,
      body,
      sensitive: opened.data,
      signatureValid: opened.valid,
    };
    calls.push(call);

    const next = script.shift();
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    if (typeof next === 'function') return next(call);

    const path = u.pathname.replace(/^.*\/api\/dfs/, '');
    if (call.method === 'POST' && path.startsWith('/check-out/initialize/')) {
      if (!call.signatureValid) return json({ reason: '16_0006_058', message: 'Failed to verify signature' });
      const orderId = String(call.sensitive?.orderId);
      state.orders.set(state.paymentReferenceId, orderId);
      return json(
        sealedResponse(
          {
            paymentReferenceId: state.paymentReferenceId,
            challenge: state.serverChallenge,
            acceptDateTime: '20261129101500',
          },
          { badSignature: options.badSignature },
        ),
      );
    }
    if (call.method === 'POST' && path.startsWith('/check-out/complete/')) {
      if (!call.signatureValid) return json({ reason: '16_0006_058', message: 'Failed to verify signature' });
      if (call.sensitive?.challenge !== state.serverChallenge) {
        return json({ reason: '16_0006_059', message: 'Invalid Sensitive Data' });
      }
      return json({
        status: 'Success',
        callBackUrl: 'http://sandbox.mynagad.com:10060/check-out/MDYyODAwNTcyNTYxNi42ODMw',
      });
    }
    if (call.method === 'GET' && path.startsWith('/verify/payment/')) {
      return json(state.payment);
    }
    if (call.method === 'POST' && path.startsWith('/purchase/cancel')) {
      if (!call.signatureValid) return json({ reason: '16_0006_058', message: 'Failed to verify signature' });
      return json(sealedResponse({ status: 'Success', cancelAmount: call.sensitive?.cancelAmount, refundRefNo: 'RF123' }));
    }
    return json({ reason: 'NOT_FOUND', message: `No route for ${call.method} ${path}` }, 404);
  };

  return { fetch, calls, state };
}
