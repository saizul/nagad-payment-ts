import { CALLBACK_SUCCESS_STATUS_CODE, STATUS_SUCCESS } from './constants.js';
import { NagadValidationError } from './errors.js';
import type { CallbackInput, CallbackParams } from './types.js';

function toRecord(input: CallbackInput): Record<string, string> {
  if (input instanceof URLSearchParams) return Object.fromEntries(input.entries());
  if (input instanceof URL) return Object.fromEntries(input.searchParams.entries());
  if (typeof input === 'string') {
    const qIndex = input.indexOf('?');
    const query = qIndex >= 0 ? input.slice(qIndex + 1) : input;
    return Object.fromEntries(new URLSearchParams(query.split('#')[0]).entries());
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === 'string') out[k] = v;
    else if (Array.isArray(v) && typeof v[0] === 'string') out[k] = v[0];
  }
  return out;
}

const pick = (r: Record<string, string>, key: string): string | undefined => {
  const v = r[key];
  return v === undefined || v === '' ? undefined : v;
};

/**
 * Parses the query string Nagad appends to your callback URL:
 * `merchant`, `order_id`, `payment_ref_id`, `status`, `status_code`,
 * `message`, `payment_dt`, `issuer_payment_ref`.
 *
 * The callback is a browser redirect and is **not signed**. Never fulfil an
 * order from it; call `confirmPayment()` (or `verifyPayment()`) instead.
 *
 * Accepts a full URL, a raw query string, `URLSearchParams`, a `URL`, or an
 * object such as Express `req.query`.
 */
export function parseCallback(input: CallbackInput): CallbackParams {
  const raw = toRecord(input);
  const paymentRefId = pick(raw, 'payment_ref_id');
  if (!paymentRefId) throw new NagadValidationError('payment_ref_id', 'is missing from the callback');
  return {
    merchant: pick(raw, 'merchant'),
    orderId: pick(raw, 'order_id'),
    paymentRefId,
    status: pick(raw, 'status'),
    statusCode: pick(raw, 'status_code'),
    message: pick(raw, 'message'),
    paymentDateTime: pick(raw, 'payment_dt'),
    issuerPaymentRef: pick(raw, 'issuer_payment_ref'),
    raw,
  };
}

/** True when the callback claims success. A hint only; confirm with Verify Payment. */
export function callbackClaimsSuccess(params: CallbackParams): boolean {
  return params.status === STATUS_SUCCESS && (params.statusCode ?? CALLBACK_SUCCESS_STATUS_CODE) === CALLBACK_SUCCESS_STATUS_CODE;
}
