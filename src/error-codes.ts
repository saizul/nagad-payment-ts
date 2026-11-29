/**
 * Hints for Nagad `reason` codes.
 *
 * Nagad's official code list is part of the merchant onboarding pack and is
 * not public. The entries below are reported by the community integration
 * guide at github.com/theshakhawat/nagad-payment-gateway-documentation and are
 * unverified. Unknown codes fall back to a generic description.
 */
export interface ErrorCodeInfo {
  /** Short English description. */
  description: string;
  /** What usually fixes it. */
  hint: string;
  /** True when sending the same request again could succeed. */
  retryable: boolean;
}

export const KNOWN_ERROR_CODES: Readonly<Record<string, ErrorCodeInfo>> = Object.freeze({
  '16_0006_058': {
    description: 'Failed to verify signature',
    hint: 'Sign with SHA256withRSA using the merchant private key whose public half is uploaded to the Nagad merchant portal.',
    retryable: false,
  },
  '16_0006_059': {
    description: 'Invalid sensitive data',
    hint: 'Check field names inside sensitiveData (for example lowercase `datetime` in the initialize payload) and that it is encrypted with the Nagad public key.',
    retryable: false,
  },
  '16_0006_064': {
    description: 'Mandatory header missing',
    hint: 'Send X-KM-Api-Version, X-KM-Client-Type and X-KM-IP-V4 (set `clientIp` in the client options).',
    retryable: false,
  },
  '16_0006_068': {
    description: 'Invalid order id',
    hint: 'Use only letters A-Z and digits 0-9 in the order id; no spaces, underscores or dashes.',
    retryable: false,
  },
  '16_0006_083': {
    description: 'Duplicate order id in the same day',
    hint: 'Generate a fresh, unique order id for every checkout attempt.',
    retryable: false,
  },
});

const UNKNOWN: ErrorCodeInfo = Object.freeze({
  description: 'Unknown Nagad error',
  hint: 'Check the message and devMessage fields, and the code list in your Nagad merchant pack.',
  retryable: false,
});

export function describeErrorCode(code: string | undefined): ErrorCodeInfo {
  if (code === undefined) return UNKNOWN;
  return KNOWN_ERROR_CODES[code] ?? UNKNOWN;
}
