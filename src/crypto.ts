import {
  constants,
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import { DHAKA_UTC_OFFSET_MINUTES } from './constants.js';
import { NagadConfigError, NagadCryptoError } from './errors.js';

/**
 * Key material accepted by the client: a PEM string (any of `PUBLIC KEY`,
 * `RSA PUBLIC KEY`, `PRIVATE KEY`, `RSA PRIVATE KEY`), the bare base64 body
 * that the Nagad merchant portal hands out, or a `KeyObject`.
 */
export type KeyInput = string | KeyObject;

const PEM_RE = /-----BEGIN [A-Z ]+-----/;

function bareBase64(input: string): string {
  return input.replace(/\\n/g, '').replace(/\s+/g, '');
}

function wrap(body: string, label: string): string {
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

/** Turns literal `\n` sequences (common in env vars) into newlines. */
function unescapePem(input: string): string {
  return input.includes('\\n') ? input.replace(/\\n/g, '\n') : input;
}

/**
 * Loads the merchant private key. Bare base64 is tried as PKCS#8 first and
 * then as PKCS#1, because the portal has issued both.
 */
export function loadPrivateKey(input: KeyInput, name = 'merchantPrivateKey'): KeyObject {
  if (typeof input !== 'string') {
    if (input.type !== 'private') throw new NagadConfigError(`${name} must be a private key`);
    return input;
  }
  const text = input.trim();
  if (!text) throw new NagadConfigError(`${name} is empty`);
  const attempts = PEM_RE.test(text)
    ? [unescapePem(text)]
    : [wrap(bareBase64(text), 'PRIVATE KEY'), wrap(bareBase64(text), 'RSA PRIVATE KEY')];
  let lastError: unknown;
  for (const pem of attempts) {
    try {
      const key = createPrivateKey(pem);
      assertRsa(key, name);
      return key;
    } catch (error) {
      if (error instanceof NagadConfigError) throw error;
      lastError = error;
    }
  }
  throw new NagadConfigError(`${name} is not a readable RSA private key`, lastError);
}

/** Loads a public key (the Nagad gateway key). Bare base64 is tried as SPKI, then PKCS#1. */
export function loadPublicKey(input: KeyInput, name = 'nagadPublicKey'): KeyObject {
  if (typeof input !== 'string') {
    if (input.type === 'private') return createPublicKey(input);
    return input;
  }
  const text = input.trim();
  if (!text) throw new NagadConfigError(`${name} is empty`);
  const attempts = PEM_RE.test(text)
    ? [unescapePem(text)]
    : [wrap(bareBase64(text), 'PUBLIC KEY'), wrap(bareBase64(text), 'RSA PUBLIC KEY')];
  let lastError: unknown;
  for (const pem of attempts) {
    try {
      const key = createPublicKey(pem);
      assertRsa(key, name);
      return key;
    } catch (error) {
      if (error instanceof NagadConfigError) throw error;
      lastError = error;
    }
  }
  throw new NagadConfigError(`${name} is not a readable RSA public key`, lastError);
}

function assertRsa(key: KeyObject, name: string): void {
  if (key.asymmetricKeyType !== 'rsa') {
    throw new NagadConfigError(`${name} must be an RSA key, got ${key.asymmetricKeyType ?? 'unknown'}`);
  }
}

/** Size of the RSA modulus in bytes. */
export function modulusBytes(key: KeyObject): number {
  const bits = key.asymmetricKeyDetails?.modulusLength;
  if (!bits) throw new NagadCryptoError('Cannot read the RSA modulus length of the key');
  return Math.ceil(bits / 8);
}

/**
 * Encrypts `plaintext` with RSA PKCS#1 v1.5 using the Nagad public key and
 * returns base64, as `openssl_public_encrypt` does in Nagad's PHP sample.
 */
export function encryptForNagad(plaintext: string, nagadPublicKey: KeyObject): string {
  const data = Buffer.from(plaintext, 'utf8');
  const max = modulusBytes(nagadPublicKey) - 11;
  if (data.length > max) {
    throw new NagadCryptoError(
      `sensitiveData is ${data.length} bytes; one RSA block holds at most ${max}. Shorten the order id or other fields.`,
    );
  }
  try {
    return publicEncrypt({ key: nagadPublicKey, padding: constants.RSA_PKCS1_PADDING }, data).toString('base64');
  } catch (error) {
    throw new NagadCryptoError('RSA encryption with the Nagad public key failed', { cause: error });
  }
}

/** SHA256withRSA (PKCS#1 v1.5) signature in base64, as `openssl_sign(..., OPENSSL_ALGO_SHA256)`. */
export function signWithMerchantKey(plaintext: string, merchantPrivateKey: KeyObject): string {
  try {
    const signer = createSign('RSA-SHA256');
    signer.update(plaintext, 'utf8');
    signer.end();
    return signer.sign(merchantPrivateKey, 'base64');
  } catch (error) {
    throw new NagadCryptoError('Signing with the merchant private key failed', { cause: error });
  }
}

/** Verifies a base64 SHA256withRSA signature over `plaintext` with the Nagad public key. */
export function verifyNagadSignature(plaintext: string, signatureB64: string, nagadPublicKey: KeyObject): boolean {
  if (!signatureB64) return false;
  try {
    const verifier = createVerify('RSA-SHA256');
    verifier.update(plaintext, 'utf8');
    verifier.end();
    return verifier.verify(nagadPublicKey, Buffer.from(signatureB64, 'base64'));
  } catch {
    return false;
  }
}

export interface DecryptOptions {
  /**
   * Skip Node's `privateDecrypt` and use the built-in BigInt implementation.
   * Used by tests; set automatically when the runtime refuses PKCS#1 v1.5
   * decryption (some Node 18/20 builds after the CVE-2023-46809 fix).
   */
  forceFallback?: boolean;
}

/**
 * Decrypts a base64 `sensitiveData` value that Nagad encrypted with the
 * merchant public key (RSA PKCS#1 v1.5), returning UTF-8 text.
 */
export function decryptFromNagad(
  ciphertextB64: string,
  merchantPrivateKey: KeyObject,
  options: DecryptOptions = {},
): string {
  const data = Buffer.from(ciphertextB64, 'base64');
  const size = modulusBytes(merchantPrivateKey);
  if (data.length === 0 || data.length % size !== 0) {
    throw new NagadCryptoError(
      `sensitiveData is ${data.length} bytes, not a multiple of the ${size}-byte key size; is the right merchant private key configured?`,
    );
  }
  // Nagad sends one block, but decrypting block by block also covers longer payloads.
  const parts: Buffer[] = [];
  for (let offset = 0; offset < data.length; offset += size) {
    parts.push(decryptBlock(data.subarray(offset, offset + size), merchantPrivateKey, options));
  }
  return Buffer.concat(parts).toString('utf8');
}

let nativePkcs1Available: boolean | undefined;

function decryptBlock(block: Buffer, key: KeyObject, options: DecryptOptions): Buffer {
  if (!options.forceFallback && nativePkcs1Available !== false) {
    try {
      const out = privateDecrypt({ key, padding: constants.RSA_PKCS1_PADDING }, block);
      nativePkcs1Available = true;
      return out;
    } catch (error) {
      if (!isPkcs1Refusal(error)) {
        throw new NagadCryptoError(
          'RSA decryption failed; check that merchantPrivateKey matches the public key uploaded to Nagad',
          { cause: error },
        );
      }
      nativePkcs1Available = false;
    }
  }
  return pkcs1DecryptFallback(block, key);
}

/**
 * True for the error Node throws when PKCS#1 v1.5 private decryption is
 * disabled (CVE-2023-46809 fix, e.g. Node 18.19+/20.11+ without OpenSSL
 * implicit rejection): `ERR_INVALID_ARG_VALUE`, "RSA_PKCS1_PADDING is no
 * longer supported for private decryption".
 */
export function isPkcs1Refusal(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null;
  if (!e || typeof e !== 'object') return false;
  const message = typeof e.message === 'string' ? e.message : '';
  return e.code === 'ERR_INVALID_ARG_VALUE' || /RSA_PKCS1_PADDING is no longer supported/i.test(message);
}

function bigFromB64url(value: string | undefined): bigint {
  if (!value) throw new NagadCryptoError('Private key is missing RSA parameters');
  const hex = Buffer.from(value, 'base64url').toString('hex');
  return hex ? BigInt(`0x${hex}`) : 0n;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

function mod(a: bigint, m: bigint): bigint {
  const r = a % m;
  return r < 0n ? r + m : r;
}

/**
 * RSA PKCS#1 v1.5 decryption in pure TypeScript (CRT with BigInt). It is
 * slower than OpenSSL and not constant-time, which is acceptable here: the
 * SDK only decrypts responses that came from Nagad over the API, it never
 * acts as a decryption oracle for third parties.
 */
export function pkcs1DecryptFallback(block: Buffer, key: KeyObject): Buffer {
  const jwk = key.export({ format: 'jwk' });
  const n = bigFromB64url(jwk.n);
  const p = bigFromB64url(jwk.p);
  const q = bigFromB64url(jwk.q);
  const dp = bigFromB64url(jwk.dp);
  const dq = bigFromB64url(jwk.dq);
  const qi = bigFromB64url(jwk.qi);
  const k = modulusBytes(key);
  if (block.length !== k) throw new NagadCryptoError('Ciphertext length does not match the key size');
  const c = BigInt(`0x${block.toString('hex')}`);
  if (c >= n) throw new NagadCryptoError('Ciphertext is out of range for this key');
  const m1 = modPow(c, dp, p);
  const m2 = modPow(c, dq, q);
  const h = mod(qi * (m1 - m2), p);
  const m = m2 + h * q;
  const em = Buffer.from(m.toString(16).padStart(k * 2, '0'), 'hex');
  // EM = 0x00 || 0x02 || PS (>= 8 non-zero bytes) || 0x00 || M
  if (em[0] !== 0x00 || em[1] !== 0x02) throw new NagadCryptoError('RSA decryption failed: invalid padding');
  const sep = em.indexOf(0x00, 2);
  if (sep < 10) throw new NagadCryptoError('RSA decryption failed: invalid padding');
  return em.subarray(sep + 1);
}

/** Random challenge for the initialize request: 40 lowercase hex characters (20 random bytes). */
export function generateChallenge(bytes: (size: number) => Buffer = randomBytes): string {
  return bytes(20).toString('hex');
}

/** Formats a date as `YYYYMMDDHHmmss` in Bangladesh time (UTC+06:00), the format Nagad expects. */
export function formatDhakaDateTime(date: Date): string {
  const shifted = new Date(date.getTime() + DHAKA_UTC_OFFSET_MINUTES * 60_000);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return (
    pad(shifted.getUTCFullYear(), 4) +
    pad(shifted.getUTCMonth() + 1) +
    pad(shifted.getUTCDate()) +
    pad(shifted.getUTCHours()) +
    pad(shifted.getUTCMinutes()) +
    pad(shifted.getUTCSeconds())
  );
}
