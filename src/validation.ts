import { NagadValidationError } from './errors.js';

const AMOUNT_RE = /^\d+(\.\d{1,2})?$/;
const ORDER_ID_RE = /^[A-Za-z0-9]+$/;
const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/**
 * Normalizes an amount to the two-decimal string Nagad expects (`"100.00"`).
 * Accepts a number or a numeric string with at most two decimals.
 */
export function formatAmount(amount: number | string, field = 'amount'): string {
  let text: string;
  if (typeof amount === 'number') {
    if (!Number.isFinite(amount)) throw new NagadValidationError(field, 'must be a finite number');
    text = String(amount);
    // Numbers such as 0.1 + 0.2 have long tails; round to cents but reject real sub-cent values.
    if (!AMOUNT_RE.test(text)) {
      const rounded = Math.round(amount * 100) / 100;
      if (Math.abs(rounded - amount) > 1e-9) {
        throw new NagadValidationError(field, 'must have at most two decimal places');
      }
      text = rounded.toFixed(2);
    }
  } else if (typeof amount === 'string') {
    text = amount.trim();
  } else {
    throw new NagadValidationError(field, 'must be a number or a numeric string');
  }
  if (!AMOUNT_RE.test(text)) {
    throw new NagadValidationError(field, 'must be a positive amount with at most two decimals, e.g. "100.00"');
  }
  const [whole = '0', frac = ''] = text.split('.');
  const normalized = `${BigInt(whole).toString()}.${frac.padEnd(2, '0')}`;
  if (/^0\.00$/.test(normalized)) throw new NagadValidationError(field, 'must be greater than zero');
  return normalized;
}

/** Converts an amount string to integer paisa for exact comparison. */
export function toPaisa(amount: string | number): bigint {
  const text = typeof amount === 'number' ? String(amount) : amount.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) throw new NagadValidationError('amount', `cannot compare amount "${text}"`);
  const [whole = '0', frac = ''] = text.split('.');
  if (frac.length > 2 && /[1-9]/.test(frac.slice(2))) {
    throw new NagadValidationError('amount', `amount "${text}" has more than two decimals`);
  }
  return BigInt(whole) * 100n + BigInt((frac.slice(0, 2) || '0').padEnd(2, '0'));
}

/** Nagad rejects order ids with anything other than letters and digits (`16_0006_068`). */
export function assertOrderId(orderId: unknown, field = 'orderId'): string {
  if (typeof orderId !== 'string' || orderId.length === 0) {
    throw new NagadValidationError(field, 'is required');
  }
  if (!ORDER_ID_RE.test(orderId)) {
    throw new NagadValidationError(field, 'may only contain letters A-Z and digits 0-9');
  }
  return orderId;
}

export function assertNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new NagadValidationError(field, 'is required');
  }
  return value;
}

export function assertMerchantId(value: unknown, field = 'merchantId'): string {
  const id = assertNonEmpty(value, field);
  if (!/^\d+$/.test(id)) throw new NagadValidationError(field, 'must contain digits only');
  return id;
}

export function assertIpv4(value: unknown, field = 'clientIp'): string {
  if (typeof value !== 'string' || !IPV4_RE.test(value)) {
    throw new NagadValidationError(field, 'must be an IPv4 address such as 203.0.113.10');
  }
  return value;
}

/** Callback URL must be absolute http(s); live mode requires https. */
export function assertCallbackUrl(value: unknown, requireHttps: boolean, field = 'callbackUrl'): string {
  const text = assertNonEmpty(value, field);
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new NagadValidationError(field, 'must be an absolute URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new NagadValidationError(field, 'must use http or https');
  }
  if (requireHttps && url.protocol !== 'https:') {
    throw new NagadValidationError(field, 'must use https in the live environment');
  }
  return text;
}
