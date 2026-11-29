// Simulates Node 20, where privateDecrypt refuses RSA_PKCS1_PADDING
// (CVE-2023-46809), so the BigInt fallback is exercised on every Node version.
import type * as NodeCrypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

const refusal = vi.hoisted(() => ({ calls: 0 }));

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof NodeCrypto>();
  return {
    ...actual,
    privateDecrypt: (...args: Parameters<typeof actual.privateDecrypt>) => {
      const options = args[0] as { padding?: number };
      if (options && typeof options === 'object' && options.padding === actual.constants.RSA_PKCS1_PADDING) {
        refusal.calls++;
        const error = new TypeError(
          'RSA_PKCS1_PADDING is no longer supported for private decryption, this can be reverted with --security-revert=CVE-2023-46809',
        ) as TypeError & { code: string };
        error.code = 'ERR_INVALID_ARG_VALUE';
        throw error;
      }
      return actual.privateDecrypt(...args);
    },
  };
});

const { constants, publicEncrypt } = await import('node:crypto');
const { decryptFromNagad, isPkcs1Refusal } = await import('../src/crypto.js');
const { makeClient } = await import('./helpers/client.js');
const { testKeys } = await import('./helpers/keys.js');

describe('Node builds that refuse PKCS#1 v1.5 private decryption', () => {
  it('recognizes the refusal error', () => {
    expect(isPkcs1Refusal(Object.assign(new TypeError('x'), { code: 'ERR_INVALID_ARG_VALUE' }))).toBe(true);
    expect(isPkcs1Refusal(new Error('RSA_PKCS1_PADDING is no longer supported for private decryption'))).toBe(true);
    expect(isPkcs1Refusal(new Error('oaep decoding error'))).toBe(false);
    expect(isPkcs1Refusal(undefined)).toBe(false);
  });

  it('decryptFromNagad falls back to the BigInt implementation', () => {
    const keys = testKeys();
    const plain = '{"paymentReferenceId":"REF","challenge":"abc"}';
    const enc = publicEncrypt(
      { key: keys.merchant.publicKey, padding: constants.RSA_PKCS1_PADDING },
      Buffer.from(plain),
    ).toString('base64');
    expect(decryptFromNagad(enc, keys.merchant.privateKey)).toBe(plain);
    expect(refusal.calls).toBeGreaterThan(0);
  });

  it('the full createPayment flow works without native PKCS#1 decryption', async () => {
    const { client, gw } = makeClient();
    const result = await client.createPayment({ orderId: 'ORD1001', amount: 250 });
    expect(result.paymentReferenceId).toBe(gw.state.paymentReferenceId);
    expect(gw.calls[1]!.sensitive).toMatchObject({ challenge: gw.state.serverChallenge, amount: '250.00' });
  });
});
