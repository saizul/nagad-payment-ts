import { generateKeyPairSync, type KeyObject } from 'node:crypto';

export interface KeyPair {
  publicKey: KeyObject;
  privateKey: KeyObject;
  /** PEM strings, generated at test time; no key material is stored in the repository. */
  publicPem: string;
  privatePem: string;
}

function make(): KeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    publicKey,
    privateKey,
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

let cache: { merchant: KeyPair; nagad: KeyPair; other: KeyPair } | undefined;

/** Merchant key pair, Nagad gateway key pair and an unrelated pair, generated once per test file. */
export function testKeys(): { merchant: KeyPair; nagad: KeyPair; other: KeyPair } {
  cache ??= { merchant: make(), nagad: make(), other: make() };
  return cache;
}

/** PEM body without header, footer or newlines, like the portal download. */
export function bareBody(pem: string): string {
  return pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
}
