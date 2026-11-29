import { constants, generateKeyPairSync, publicEncrypt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptFromNagad,
  encryptForNagad,
  formatDhakaDateTime,
  generateChallenge,
  loadPrivateKey,
  loadPublicKey,
  pkcs1DecryptFallback,
  signWithMerchantKey,
  verifyNagadSignature,
} from '../src/crypto.js';
import { NagadConfigError, NagadCryptoError } from '../src/errors.js';
import { bareBody, testKeys } from './helpers/keys.js';

const keys = testKeys();

describe('loadPrivateKey', () => {
  it('reads a PKCS#8 PEM', () => {
    expect(loadPrivateKey(keys.merchant.privatePem).type).toBe('private');
  });

  it('reads a PKCS#1 PEM', () => {
    const pem = keys.merchant.privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
    expect(loadPrivateKey(pem).asymmetricKeyType).toBe('rsa');
  });

  it('reads the bare base64 body of a PKCS#8 key', () => {
    expect(loadPrivateKey(bareBody(keys.merchant.privatePem)).type).toBe('private');
  });

  it('reads the bare base64 body of a PKCS#1 key', () => {
    const pem = keys.merchant.privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
    expect(loadPrivateKey(bareBody(pem)).type).toBe('private');
  });

  it('accepts PEM with literal \\n sequences from an env var', () => {
    const escaped = keys.merchant.privatePem.trim().replace(/\n/g, '\\n');
    expect(loadPrivateKey(escaped).type).toBe('private');
  });

  it('accepts a KeyObject', () => {
    expect(loadPrivateKey(keys.merchant.privateKey)).toBe(keys.merchant.privateKey);
  });

  it('rejects a public KeyObject', () => {
    expect(() => loadPrivateKey(keys.merchant.publicKey)).toThrow(NagadConfigError);
  });

  it('rejects empty and unreadable input without echoing it', () => {
    expect(() => loadPrivateKey('   ')).toThrow(/empty/);
    try {
      loadPrivateKey('not-a-key-at-all');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(NagadConfigError);
      expect((error as Error).message).not.toContain('not-a-key-at-all');
    }
  });

  it('rejects non-RSA keys', () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    expect(() => loadPrivateKey(pem)).toThrow(/RSA/);
  });
});

describe('loadPublicKey', () => {
  it('reads SPKI PEM, PKCS#1 PEM and bare base64', () => {
    const pkcs1 = keys.nagad.publicKey.export({ type: 'pkcs1', format: 'pem' }).toString();
    expect(loadPublicKey(keys.nagad.publicPem).type).toBe('public');
    expect(loadPublicKey(pkcs1).type).toBe('public');
    expect(loadPublicKey(bareBody(keys.nagad.publicPem)).type).toBe('public');
    expect(loadPublicKey(bareBody(pkcs1)).type).toBe('public');
  });

  it('derives the public key from a private KeyObject', () => {
    expect(loadPublicKey(keys.nagad.privateKey).type).toBe('public');
  });

  it('rejects garbage', () => {
    expect(() => loadPublicKey('abc')).toThrow(NagadConfigError);
  });
});

describe('encryption and decryption', () => {
  it('round-trips through the Nagad and merchant keys', () => {
    const plain = JSON.stringify({ merchantId: '1', orderId: 'A1', challenge: 'x'.repeat(40) });
    const enc = encryptForNagad(plain, keys.merchant.publicKey);
    expect(decryptFromNagad(enc, keys.merchant.privateKey)).toBe(plain);
  });

  it('produces a fresh ciphertext each time (random padding)', () => {
    const a = encryptForNagad('same', keys.nagad.publicKey);
    const b = encryptForNagad('same', keys.nagad.publicKey);
    expect(a).not.toBe(b);
  });

  it('refuses plaintext larger than one RSA block', () => {
    expect(() => encryptForNagad('x'.repeat(246), keys.nagad.publicKey)).toThrow(NagadCryptoError);
    expect(() => encryptForNagad('x'.repeat(245), keys.nagad.publicKey)).not.toThrow();
  });

  it('the BigInt fallback matches native decryption', () => {
    const plain = '{"paymentReferenceId":"REF","challenge":"abc","acceptDateTime":"20261129101500"}';
    const enc = publicEncrypt(
      { key: keys.merchant.publicKey, padding: constants.RSA_PKCS1_PADDING },
      Buffer.from(plain),
    ).toString('base64');
    expect(decryptFromNagad(enc, keys.merchant.privateKey, { forceFallback: true })).toBe(plain);
  });

  it('the fallback rejects ciphertext with invalid padding', () => {
    const raw = Buffer.alloc(256, 1);
    raw[0] = 0;
    expect(() => pkcs1DecryptFallback(raw, keys.merchant.privateKey)).toThrow(/padding|range/);
  });

  it('rejects ciphertext whose length is not a multiple of the key size', () => {
    expect(() => decryptFromNagad(Buffer.alloc(100).toString('base64'), keys.merchant.privateKey)).toThrow(
      /multiple/,
    );
    expect(() => decryptFromNagad('', keys.merchant.privateKey)).toThrow(NagadCryptoError);
  });

  it('decrypts multi-block payloads block by block', () => {
    const p1 = 'a'.repeat(200);
    const p2 = 'b'.repeat(50);
    const enc = Buffer.concat([
      publicEncrypt({ key: keys.merchant.publicKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(p1)),
      publicEncrypt({ key: keys.merchant.publicKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(p2)),
    ]).toString('base64');
    expect(decryptFromNagad(enc, keys.merchant.privateKey)).toBe(p1 + p2);
  });
});

describe('signatures', () => {
  it('signs with SHA256withRSA and verifies with the matching public key', () => {
    const sig = signWithMerchantKey('payload', keys.nagad.privateKey);
    expect(verifyNagadSignature('payload', sig, keys.nagad.publicKey)).toBe(true);
  });

  it('fails for tampered data, the wrong key, and empty or junk signatures', () => {
    const sig = signWithMerchantKey('payload', keys.nagad.privateKey);
    expect(verifyNagadSignature('payload!', sig, keys.nagad.publicKey)).toBe(false);
    expect(verifyNagadSignature('payload', sig, keys.other.publicKey)).toBe(false);
    expect(verifyNagadSignature('payload', '', keys.nagad.publicKey)).toBe(false);
    expect(verifyNagadSignature('payload', '%%%', keys.nagad.publicKey)).toBe(false);
  });
});

describe('helpers', () => {
  it('generateChallenge returns 40 hex characters', () => {
    expect(generateChallenge()).toMatch(/^[0-9a-f]{40}$/);
    expect(generateChallenge(() => Buffer.alloc(20, 0xab))).toBe('ab'.repeat(20));
  });

  it('formatDhakaDateTime uses UTC+6', () => {
    expect(formatDhakaDateTime(new Date('2026-11-29T04:15:09Z'))).toBe('20261129101509');
  });

  it('formatDhakaDateTime rolls over the date at Dhaka midnight', () => {
    expect(formatDhakaDateTime(new Date('2026-12-31T18:00:00Z'))).toBe('20270101000000');
    expect(formatDhakaDateTime(new Date('2026-12-31T17:59:59Z'))).toBe('20261231235959');
  });
});
