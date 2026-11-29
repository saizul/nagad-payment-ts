/**
 * Values used by the Nagad merchant checkout API.
 *
 * Nagad does not publish its merchant API documentation openly; it is shared
 * with merchants during onboarding. Every value here matches Nagad's PHP
 * sample code as redistributed by several independent open-source
 * integrations. See "Verification status" in the README.
 */

/** Gateway base URLs. Paths such as `/check-out/initialize/...` are appended to these. */
export const BASE_URLS = Object.freeze({
  sandbox: 'http://sandbox.mynagad.com:10080/remote-payment-gateway-1.0/api/dfs',
  live: 'https://api.mynagad.com/api/dfs',
} as const);

export type NagadEnvironment = keyof typeof BASE_URLS;

/** Value of the `X-KM-Api-Version` header used by the sample code. */
export const DEFAULT_API_VERSION = 'v-0.2.0';

/** ISO 4217 numeric code for Bangladeshi Taka. Nagad expects it as a string. */
export const CURRENCY_CODE_BDT = '050';

/** `status_code` Nagad appends to the callback URL for a successful payment. */
export const CALLBACK_SUCCESS_STATUS_CODE = '00_0000_000';

/** `status` value for a successful payment (callback, complete and verify responses). */
export const STATUS_SUCCESS = 'Success';

/**
 * Values seen for the `X-KM-Client-Type` header. `PC_WEB` is the one used by
 * every sample; the others come from community code and are unverified.
 */
export const CLIENT_TYPES = ['PC_WEB', 'MOBILE_WEB', 'MOBILE_APP', 'WALLET_WEB_VIEW', 'BILL_KEY'] as const;
export type ClientType = (typeof CLIENT_TYPES)[number];

/** Bangladesh Standard Time is UTC+06:00 with no daylight saving. */
export const DHAKA_UTC_OFFSET_MINUTES = 6 * 60;

export const DEFAULT_TIMEOUT_MS = 30_000;

export type NagadOperation = 'initialize' | 'complete' | 'verifyPayment' | 'refund';

/**
 * Largest plaintext that fits in one RSA PKCS#1 v1.5 block for a 2048-bit key
 * (256 - 11 bytes). Nagad encrypts each `sensitiveData` as a single block.
 */
export const RSA_2048_MAX_PLAINTEXT = 245;
