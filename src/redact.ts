const SENSITIVE_KEYS = new Set([
  'sensitivedata',
  'sensitivedatacancelrequest',
  'signature',
  'challenge',
  'merchantprivatekey',
  'privatekey',
]);

const MOBILE_KEYS = new Set(['clientmobileno', 'merchantmobileno', 'accountnumber']);

export const REDACTED = '[REDACTED]';

/** Returns a deep copy with encrypted blobs, signatures and challenges replaced, and wallet numbers masked. */
export function redact<T>(value: T): T {
  return walk(value) as T;
}

function walk(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(walk);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const key = k.toLowerCase();
      if (SENSITIVE_KEYS.has(key)) out[k] = v === null || v === undefined ? v : REDACTED;
      else if (MOBILE_KEYS.has(key) && typeof v === 'string') out[k] = maskWallet(v);
      else out[k] = walk(v);
    }
    return out;
  }
  return value;
}

/**
 * Masks a wallet number, keeping the first three and last three digits:
 * `017*****575`. Values Nagad already masked (`016****5428`) keep their mask.
 */
export function maskWallet(wallet: string | undefined | null): string | undefined | null {
  if (!wallet) return wallet;
  if (wallet.includes('*')) return wallet;
  const digits = wallet.replace(/\D/g, '');
  if (digits.length < 6) return '***';
  return `${digits.slice(0, 3)}${'*'.repeat(digits.length - 6)}${digits.slice(-3)}`;
}
