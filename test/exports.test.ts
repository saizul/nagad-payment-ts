import { describe, expect, it } from 'vitest';
import * as sdk from '../src/index.js';
import { MemoryRefundStore } from '../src/refund-store.js';

describe('public API', () => {
  it('exports the client, errors, helpers and constants', () => {
    for (const name of [
      'NagadClient',
      'NagadError',
      'NagadApiError',
      'NagadSignatureError',
      'NagadMismatchError',
      'parseCallback',
      'formatAmount',
      'encryptForNagad',
      'decryptFromNagad',
      'MemoryRefundStore',
    ]) {
      expect(sdk).toHaveProperty(name);
    }
    expect(sdk.CURRENCY_CODE_BDT).toBe('050');
    expect(sdk.DEFAULT_API_VERSION).toBe('v-0.2.0');
    expect(sdk.CLIENT_TYPES).toContain('PC_WEB');
    expect(sdk.VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('error classes keep their names and instanceof chain', () => {
    const e = new sdk.NagadTimeoutError('x');
    expect(e).toBeInstanceOf(sdk.NagadNetworkError);
    expect(e).toBeInstanceOf(sdk.NagadError);
    expect(e.name).toBe('NagadTimeoutError');
    expect(e.retryable).toBe(true);
    expect(new sdk.NagadValidationError('amount', 'bad').field).toBe('amount');
  });
});

describe('MemoryRefundStore', () => {
  it('acquires once until released or expired', () => {
    let now = 0;
    const store = new MemoryRefundStore(() => now);
    expect(store.acquire('k', 100)).toBe(true);
    expect(store.acquire('k', 100)).toBe(false);
    now = 101;
    expect(store.acquire('k', 100)).toBe(true);
    store.release('k');
    expect(store.size).toBe(0);
    expect(store.acquire('k', 100)).toBe(true);
  });
});
