import { describe, expect, it } from 'vitest';
import { callbackClaimsSuccess, parseCallback } from '../src/callback.js';
import { NagadValidationError } from '../src/errors.js';

const URL_TEXT =
  'https://shop.example.com/nagad/callback?merchant=683002007104225&order_id=ORD1001&payment_ref_id=MDYy%3D%3D&status=Success&status_code=00_0000_000&message=Successful%20Transaction&payment_dt=20261129101630&issuer_payment_ref=MTEy';

describe('parseCallback', () => {
  it('parses a full callback URL', () => {
    const p = parseCallback(URL_TEXT);
    expect(p).toMatchObject({
      merchant: '683002007104225',
      orderId: 'ORD1001',
      paymentRefId: 'MDYy==',
      status: 'Success',
      statusCode: '00_0000_000',
      message: 'Successful Transaction',
      paymentDateTime: '20261129101630',
      issuerPaymentRef: 'MTEy',
    });
    expect(p.raw.order_id).toBe('ORD1001');
  });

  it('parses a bare query string, URLSearchParams and URL', () => {
    const q = URL_TEXT.split('?')[1] as string;
    expect(parseCallback(q).orderId).toBe('ORD1001');
    expect(parseCallback(`?${q}`).orderId).toBe('ORD1001');
    expect(parseCallback(new URLSearchParams(q)).orderId).toBe('ORD1001');
    expect(parseCallback(new URL(URL_TEXT)).orderId).toBe('ORD1001');
  });

  it('parses an Express-style query object, taking the first of repeated keys', () => {
    const p = parseCallback({ payment_ref_id: ['REF1', 'REF2'], status: 'Aborted', other: undefined });
    expect(p.paymentRefId).toBe('REF1');
    expect(p.status).toBe('Aborted');
  });

  it('ignores a fragment', () => {
    expect(parseCallback('payment_ref_id=R1#frag').paymentRefId).toBe('R1');
  });

  it('requires payment_ref_id', () => {
    expect(() => parseCallback('status=Success')).toThrow(NagadValidationError);
    expect(() => parseCallback({ payment_ref_id: '' })).toThrow(/payment_ref_id/);
  });

  it('callbackClaimsSuccess checks status and status_code', () => {
    expect(callbackClaimsSuccess(parseCallback(URL_TEXT))).toBe(true);
    expect(callbackClaimsSuccess(parseCallback('payment_ref_id=R&status=Success&status_code=11_0000_001'))).toBe(false);
    expect(callbackClaimsSuccess(parseCallback('payment_ref_id=R&status=Aborted'))).toBe(false);
  });
});
