import { NagadClient } from '../../src/client.js';
import type { NagadClientOptions } from '../../src/types.js';
import { CALLBACK_URL, CLIENT_IP, MERCHANT_ID, MERCHANT_NUMBER, fakeNagad, type FakeNagadOptions } from './fake-nagad.js';
import { testKeys } from './keys.js';

/** Fixed clock: 2026-11-29 04:15:00 UTC = 10:15:00 in Dhaka. */
export const FIXED_NOW = new Date('2026-11-29T04:15:00Z');

export function makeClient(fake: FakeNagadOptions = {}, overrides: Partial<NagadClientOptions> = {}) {
  const gw = fakeNagad(fake);
  const keys = testKeys();
  const sleeps: number[] = [];
  const logs: unknown[] = [];
  const client = new NagadClient({
    merchantId: MERCHANT_ID,
    merchantNumber: MERCHANT_NUMBER,
    merchantPrivateKey: keys.merchant.privatePem,
    nagadPublicKey: keys.nagad.publicPem,
    callbackUrl: CALLBACK_URL,
    clientIp: CLIENT_IP,
    fetch: gw.fetch,
    now: () => FIXED_NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    logger: (e) => logs.push(e),
    ...overrides,
  });
  return { client, gw, sleeps, logs };
}
