import { describe, expect, it } from 'vitest';
import { NagadValidationError } from '../src/errors.js';
import {
  assertCallbackUrl,
  assertIpv4,
  assertMerchantId,
  assertOrderId,
  formatAmount,
  toPaisa,
} from '../src/validation.js';
import { maskWallet, redact, REDACTED } from '../src/redact.js';

describe('formatAmount', () => {
  it.each([
    [100, '100.00'],
    [99.5, '99.50'],
    ['10', '10.00'],
    ['10.5', '10.50'],
    [' 7.25 ', '7.25'],
    ['007.10', '7.10'],
    [0.1 + 0.2, '0.30'],
  ])('formats %s as %s', (input, expected) => {
    expect(formatAmount(input)).toBe(expected);
  });

  it.each([[0], ['0.00'], [-5], ['1.234'], ['abc'], ['1e3'], [Number.NaN], [Infinity], [1.005001]])(
    'rejects %s',
    (input) => {
      expect(() => formatAmount(input as number)).toThrow(NagadValidationError);
    },
  );

  it('rejects non-number types', () => {
    expect(() => formatAmount(null as unknown as number)).toThrow(/number/);
  });
});

describe('toPaisa', () => {
  it('compares amounts exactly', () => {
    expect(toPaisa('16')).toBe(1600n);
    expect(toPaisa('16.0')).toBe(1600n);
    expect(toPaisa('16.000')).toBe(1600n);
    expect(toPaisa('250.75')).toBe(25075n);
  });

  it('refuses sub-paisa precision and junk', () => {
    expect(() => toPaisa('1.001')).toThrow();
    expect(() => toPaisa('x')).toThrow();
  });
});

describe('field checks', () => {
  it('accepts alphanumeric order ids and rejects others', () => {
    expect(assertOrderId('ORD1001')).toBe('ORD1001');
    for (const bad of ['', 'ORD_1', 'ORD-1', 'ORD 1', undefined]) {
      expect(() => assertOrderId(bad)).toThrow(NagadValidationError);
    }
  });

  it('merchant id must be digits', () => {
    expect(assertMerchantId('683002007104225')).toBe('683002007104225');
    expect(() => assertMerchantId('68300A')).toThrow(/digits/);
  });

  it('validates IPv4', () => {
    expect(assertIpv4('203.0.113.10')).toBe('203.0.113.10');
    for (const bad of ['::1', '256.1.1.1', '1.2.3', 'localhost']) {
      expect(() => assertIpv4(bad)).toThrow(NagadValidationError);
    }
  });

  it('validates callback URLs and enforces https when asked', () => {
    expect(assertCallbackUrl('http://localhost:3000/cb', false)).toBe('http://localhost:3000/cb');
    expect(() => assertCallbackUrl('http://shop.example.com/cb', true)).toThrow(/https/);
    expect(() => assertCallbackUrl('/relative', false)).toThrow(/absolute/);
    expect(() => assertCallbackUrl('ftp://x.example.com', false)).toThrow(/http/);
  });
});

describe('redaction', () => {
  it('redacts encrypted payloads, signatures and challenges deeply', () => {
    const out = redact({ sensitiveData: 'abc', nested: [{ signature: 'sig', challenge: 'c' }], ok: 1 });
    expect(out).toEqual({ sensitiveData: REDACTED, nested: [{ signature: REDACTED, challenge: REDACTED }], ok: 1 });
  });

  it('masks wallet numbers and keeps existing masks', () => {
    expect(maskWallet('01712345575')).toBe('017*****575');
    expect(maskWallet('016****5428')).toBe('016****5428');
    expect(maskWallet('123')).toBe('***');
    expect(redact({ clientMobileNo: '01712345575' })).toEqual({ clientMobileNo: '017*****575' });
  });
});
