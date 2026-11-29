import type { ClientType, NagadEnvironment } from './constants.js';
import type { KeyInput } from './crypto.js';
import type { FetchLike, Logger, RetryOptions } from './http.js';
import type { RefundStore } from './refund-store.js';

/** How response signatures from Nagad are handled. */
export type SignatureMode = 'strict' | 'warn' | 'off';

export interface NagadClientOptions {
  /** Merchant id from the Nagad merchant portal (digits). */
  merchantId: string;
  /** Merchant wallet number. Sent as `accountNumber` on initialize; optional in the sample code. */
  merchantNumber?: string;
  /** Merchant RSA private key: PEM, bare base64 from the portal, or a KeyObject. */
  merchantPrivateKey: KeyInput;
  /** Nagad gateway RSA public key ("PG public key"): PEM, bare base64, or a KeyObject. */
  nagadPublicKey: KeyInput;
  /** `sandbox` (default) or `live`. Ignored when `baseUrl` is set. */
  environment?: NagadEnvironment;
  /** Override the gateway base URL, e.g. a sandbox host Nagad gave you. No trailing slash needed. */
  baseUrl?: string;
  /** Default `merchantCallbackURL`. Can be overridden per payment. */
  callbackUrl?: string;
  /**
   * IPv4 sent in `X-KM-IP-V4`. Nagad's sample sends the customer's IP; other
   * integrations send the server's whitelisted public IP. Can be overridden per call.
   */
  clientIp?: string;
  /** `X-KM-Client-Type`. Default `PC_WEB`. */
  clientType?: ClientType;
  /** `X-KM-Api-Version`. Default `v-0.2.0`. */
  apiVersion?: string;
  /**
   * Verify the signature Nagad attaches to encrypted responses with
   * `nagadPublicKey`. `strict` (default) throws `NagadSignatureError`,
   * `warn` logs and continues, `off` skips the check.
   */
  responseSignatures?: SignatureMode;
  /** Per-request timeout in ms. Default 30000. */
  timeoutMs?: number;
  /** Retry policy for retryable operations (Verify Payment only by default). */
  retry?: Partial<RetryOptions>;
  /** Custom fetch. Defaults to `globalThis.fetch`. */
  fetch?: FetchLike;
  /** Structured logger. Entries never contain keys, encrypted payloads or full wallet numbers. */
  logger?: Logger;
  /** Store for the duplicate-refund guard. Default: in memory. */
  refundStore?: RefundStore;
  /** Clock, for tests. */
  now?: () => Date;
  /** Random source for challenges and reference numbers, for tests. */
  randomBytes?: (size: number) => Buffer;
  /** Sleep used between retries, for tests. */
  sleep?: (ms: number) => Promise<void>;
}

export interface CallOptions {
  /** Override `X-KM-IP-V4` for this call (e.g. the customer's IP). */
  ip?: string;
  /** Override `X-KM-Client-Type` for this call. */
  clientType?: ClientType;
  /** Abort the request. */
  signal?: AbortSignal;
}

export interface InitializeParams extends CallOptions {
  /** Your order id. Letters and digits only, unique per day. */
  orderId: string;
  /** Override `accountNumber` (defaults to `merchantNumber`). */
  accountNumber?: string;
}

/** Decrypted initialize response. */
export interface InitializeResult {
  orderId: string;
  paymentReferenceId: string;
  /** Challenge chosen by Nagad; it must be echoed in the complete request. */
  challenge: string;
  acceptDateTime: string | undefined;
  /** `dateTime` the SDK sent (`YYYYMMDDHHmmss`, Dhaka time). */
  dateTime: string;
  /** Full decrypted payload. */
  data: Record<string, unknown>;
}

/** Shown on the Nagad payment page. Keys follow Nagad's sample; all optional and unverified. */
export interface AdditionalMerchantInfo {
  serviceName?: string;
  serviceLogoURL?: string;
  additionalFieldNameEN?: string;
  additionalFieldNameBN?: string;
  additionalFieldValue?: string;
  [key: string]: unknown;
}

export interface CompleteParams extends CallOptions {
  paymentReferenceId: string;
  orderId: string;
  /** Amount in BDT, e.g. `100` or `"100.00"`. */
  amount: number | string;
  /** Challenge from the initialize response. */
  challenge: string;
  /** Overrides the client's `callbackUrl`. */
  callbackUrl?: string;
  additionalMerchantInfo?: AdditionalMerchantInfo;
}

export interface CompleteResult {
  status: string;
  /** Nagad payment page. Redirect the customer here. */
  callBackUrl: string;
  data: Record<string, unknown>;
}

export interface CreatePaymentParams extends CallOptions {
  orderId: string;
  amount: number | string;
  callbackUrl?: string;
  accountNumber?: string;
  additionalMerchantInfo?: AdditionalMerchantInfo;
}

export interface CreatePaymentResult {
  /** Redirect the customer here. */
  redirectUrl: string;
  paymentReferenceId: string;
  orderId: string;
  /** Normalized amount that was sent, e.g. `"100.00"`. */
  amount: string;
}

/**
 * Status values. `Success` is confirmed by every sample; `Aborted` appears in
 * community code; the others are common gateway values and unverified.
 */
export type PaymentStatus = 'Success' | 'Aborted' | 'Cancelled' | 'Failed' | 'Pending' | (string & {});

/** Response of `GET /verify/payment/{paymentRefId}`. Fields follow published sample responses. */
export interface VerifyPaymentResponse {
  merchantId: string;
  orderId: string;
  paymentRefId: string;
  /** Amount as Nagad returns it, e.g. `"16"` or `"100.00"`. */
  amount: string;
  /** Masked by Nagad, e.g. `016****5428`. */
  clientMobileNo: string | null;
  merchantMobileNo: string | null;
  orderDateTime: string | null;
  issuerPaymentDateTime: string | null;
  issuerPaymentRefNo: string | null;
  additionalMerchantInfo: unknown;
  status: PaymentStatus;
  statusCode: string;
  cancelIssuerDateTime: string | null;
  cancelIssuerRefNo: string | null;
  [key: string]: unknown;
}

export interface VerifyOptions {
  signal?: AbortSignal;
  /** Override the retry decision (Verify is retried by default). */
  retry?: boolean;
}

/** Query parameters Nagad appends to `merchantCallbackURL`. */
export interface CallbackParams {
  merchant: string | undefined;
  orderId: string | undefined;
  paymentRefId: string;
  status: PaymentStatus | undefined;
  statusCode: string | undefined;
  message: string | undefined;
  /** `YYYYMMDDHHmmss`. */
  paymentDateTime: string | undefined;
  issuerPaymentRef: string | undefined;
  /** Every query parameter as received. */
  raw: Record<string, string>;
}

export type CallbackInput =
  | string
  | URL
  | URLSearchParams
  | Record<string, string | string[] | undefined>;

export interface ConfirmPaymentOptions extends VerifyOptions {
  /** Amount your order expects. Strongly recommended. */
  expectedAmount?: number | string;
  /** Order id your session expects. */
  expectedOrderId?: string;
}

export interface ConfirmPaymentResult {
  /** True only when Verify Payment says `Success` and every check passed. */
  paid: boolean;
  status: PaymentStatus;
  payment: VerifyPaymentResponse;
  callback: CallbackParams;
}

export interface RefundParams {
  paymentRefId: string;
  /** Amount to refund. Defaults to the full original amount. */
  amount?: number | string;
  /**
   * Your unique reference for this refund (letters and digits). Use a
   * stable value such as your refund row id, so retries are caught by the
   * duplicate guard. Generated when omitted.
   */
  referenceNo?: string;
  /** Free text reason. Default `Requested for refund`. */
  referenceMessage?: string;
  /** Build and return the request without sending it. */
  dryRun?: boolean;
  signal?: AbortSignal;
}

export interface RefundRequestPreview {
  method: 'POST';
  path: string;
  /** Plaintext of `sensitiveDataCancelRequest` before encryption. */
  payload: {
    merchantId: string;
    originalRequestDate: string;
    originalAmount: string;
    cancelAmount: string;
    referenceNo: string;
    referenceMessage: string;
  };
}

export type RefundResult =
  | { dryRun: true; request: RefundRequestPreview; payment: VerifyPaymentResponse }
  | {
      dryRun: false;
      request: RefundRequestPreview;
      payment: VerifyPaymentResponse;
      /** Decrypted response, or the plain body when Nagad sent no `sensitiveData`. */
      data: Record<string, unknown>;
    };
