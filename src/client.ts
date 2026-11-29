import { randomBytes as nodeRandomBytes, type KeyObject } from 'node:crypto';
import {
  BASE_URLS,
  CLIENT_TYPES,
  CURRENCY_CODE_BDT,
  DEFAULT_API_VERSION,
  STATUS_SUCCESS,
  type ClientType,
  type NagadOperation,
} from './constants.js';
import {
  decryptFromNagad,
  encryptForNagad,
  formatDhakaDateTime,
  generateChallenge,
  loadPrivateKey,
  loadPublicKey,
  signWithMerchantKey,
  verifyNagadSignature,
} from './crypto.js';
import {
  NagadApiError,
  NagadConfigError,
  NagadCryptoError,
  NagadDuplicateRefundError,
  NagadMismatchError,
  NagadResponseError,
  NagadSignatureError,
  NagadValidationError,
} from './errors.js';
import { HttpClient } from './http.js';
import { parseCallback } from './callback.js';
import { MemoryRefundStore, type RefundStore } from './refund-store.js';
import { redact } from './redact.js';
import {
  assertCallbackUrl,
  assertIpv4,
  assertMerchantId,
  assertNonEmpty,
  assertOrderId,
  formatAmount,
  toPaisa,
} from './validation.js';
import type {
  CallOptions,
  CallbackInput,
  CompleteParams,
  CompleteResult,
  ConfirmPaymentOptions,
  ConfirmPaymentResult,
  CreatePaymentParams,
  CreatePaymentResult,
  InitializeParams,
  InitializeResult,
  NagadClientOptions,
  RefundParams,
  RefundRequestPreview,
  RefundResult,
  SignatureMode,
  VerifyOptions,
  VerifyPaymentResponse,
} from './types.js';

interface EncryptedBody {
  sensitiveData?: unknown;
  signature?: unknown;
  [key: string]: unknown;
}

const REFUND_LOCK_TTL_MS = 7 * 24 * 3_600_000;
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/**
 * Client for the Nagad merchant checkout API.
 *
 * ```ts
 * const nagad = new NagadClient({ merchantId, merchantPrivateKey, nagadPublicKey, clientIp, callbackUrl });
 * const { redirectUrl } = await nagad.createPayment({ orderId: 'ORD1001', amount: 250 });
 * ```
 */
export class NagadClient {
  readonly merchantId: string;
  readonly environment: 'sandbox' | 'live' | 'custom';
  readonly baseUrl: string;
  private readonly merchantNumber: string | undefined;
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;
  private readonly callbackUrl: string | undefined;
  private readonly clientIp: string | undefined;
  private readonly clientType: ClientType;
  private readonly apiVersion: string;
  private readonly signatureMode: SignatureMode;
  private readonly http: HttpClient;
  private readonly refundStore: RefundStore;
  private readonly now: () => Date;
  private readonly randomBytes: (size: number) => Buffer;

  constructor(options: NagadClientOptions) {
    if (!options || typeof options !== 'object') throw new NagadConfigError('options are required');
    try {
      this.merchantId = assertMerchantId(options.merchantId);
    } catch (error) {
      throw new NagadConfigError((error as Error).message);
    }
    this.merchantNumber = options.merchantNumber || undefined;
    if (options.merchantPrivateKey === undefined) throw new NagadConfigError('merchantPrivateKey is required');
    if (options.nagadPublicKey === undefined) throw new NagadConfigError('nagadPublicKey is required');
    this.privateKey = loadPrivateKey(options.merchantPrivateKey);
    this.publicKey = loadPublicKey(options.nagadPublicKey);

    if (options.baseUrl) {
      this.environment = 'custom';
      this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    } else {
      const env = options.environment ?? 'sandbox';
      if (env !== 'sandbox' && env !== 'live') {
        throw new NagadConfigError(`environment must be "sandbox" or "live", got "${String(env)}"`);
      }
      this.environment = env;
      this.baseUrl = BASE_URLS[env];
    }

    const requireHttps = this.environment === 'live';
    if (options.callbackUrl !== undefined) {
      try {
        this.callbackUrl = assertCallbackUrl(options.callbackUrl, requireHttps);
      } catch (error) {
        throw new NagadConfigError((error as Error).message);
      }
    }
    if (options.clientIp !== undefined) {
      try {
        this.clientIp = assertIpv4(options.clientIp);
      } catch (error) {
        throw new NagadConfigError((error as Error).message);
      }
    }
    this.clientType = options.clientType ?? 'PC_WEB';
    if (!CLIENT_TYPES.includes(this.clientType)) {
      throw new NagadConfigError(`clientType must be one of ${CLIENT_TYPES.join(', ')}`);
    }
    this.apiVersion = options.apiVersion ?? DEFAULT_API_VERSION;
    this.signatureMode = options.responseSignatures ?? 'strict';
    if (!['strict', 'warn', 'off'].includes(this.signatureMode)) {
      throw new NagadConfigError('responseSignatures must be "strict", "warn" or "off"');
    }
    this.now = options.now ?? (() => new Date());
    this.randomBytes = options.randomBytes ?? nodeRandomBytes;
    this.refundStore = options.refundStore ?? new MemoryRefundStore();
    this.http = new HttpClient({
      baseUrl: this.baseUrl,
      headers: () => ({ 'X-KM-Api-Version': this.apiVersion }),
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.retry ? { retry: options.retry } : {}),
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.sleep ? { sleep: options.sleep } : {}),
    });
  }

  /** The `X-KM-*` headers for a call. */
  private kmHeaders(call: CallOptions): Record<string, string> {
    const ip = call.ip ?? this.clientIp;
    if (ip === undefined) {
      throw new NagadValidationError('clientIp', 'set clientIp in the client options or pass ip for this call (X-KM-IP-V4)');
    }
    assertIpv4(ip, call.ip === undefined ? 'clientIp' : 'ip');
    const clientType = call.clientType ?? this.clientType;
    if (!CLIENT_TYPES.includes(clientType)) {
      throw new NagadValidationError('clientType', `must be one of ${CLIENT_TYPES.join(', ')}`);
    }
    return { 'X-KM-IP-V4': ip, 'X-KM-Client-Type': clientType };
  }

  /** JSON-encodes, encrypts with the Nagad key and signs with the merchant key. */
  private seal(payload: Record<string, unknown>): { sensitiveData: string; signature: string } {
    const json = JSON.stringify(payload);
    return {
      sensitiveData: encryptForNagad(json, this.publicKey),
      signature: signWithMerchantKey(json, this.privateKey),
    };
  }

  /** Decrypts `sensitiveData`, checks its signature according to `responseSignatures`, and parses JSON. */
  private open(body: EncryptedBody, operation: NagadOperation): Record<string, unknown> {
    if (typeof body.sensitiveData !== 'string' || body.sensitiveData.length === 0) {
      throw new NagadResponseError(`Nagad ${operation} response has no sensitiveData`, {
        code: 'INVALID_RESPONSE',
        operation,
        raw: redact(body),
      });
    }
    const plaintext = decryptFromNagad(body.sensitiveData, this.privateKey);
    if (this.signatureMode !== 'off') {
      const signature = typeof body.signature === 'string' ? body.signature : '';
      if (!verifyNagadSignature(plaintext, signature, this.publicKey)) {
        if (this.signatureMode === 'strict') throw new NagadSignatureError(operation, redact(body));
        this.http.log({
          level: 'warn',
          event: 'signature',
          operation,
          attempt: 1,
          code: 'INVALID_SIGNATURE',
          message: 'Response signature did not verify; continuing because responseSignatures is "warn"',
        });
      }
    }
    let data: unknown;
    try {
      data = JSON.parse(plaintext);
    } catch (error) {
      throw new NagadCryptoError(
        `Decrypted ${operation} sensitiveData is not JSON; check that merchantPrivateKey is the key whose public half Nagad has`,
        { operation, cause: error },
      );
    }
    if (!data || typeof data !== 'object') {
      throw new NagadCryptoError(`Decrypted ${operation} sensitiveData is not a JSON object`, { operation });
    }
    return data as Record<string, unknown>;
  }

  /**
   * Step 1: `POST /check-out/initialize/{merchantId}/{orderId}`.
   * Returns the payment reference id and Nagad's challenge.
   */
  async initialize(params: InitializeParams): Promise<InitializeResult> {
    const orderId = assertOrderId(params?.orderId);
    const headers = this.kmHeaders(params);
    const dateTime = formatDhakaDateTime(this.now());
    const sensitive = {
      merchantId: this.merchantId,
      datetime: dateTime,
      orderId,
      challenge: generateChallenge(this.randomBytes),
    };
    const accountNumber = params.accountNumber ?? this.merchantNumber;
    const body = {
      ...(accountNumber ? { accountNumber } : {}),
      dateTime,
      ...this.seal(sensitive),
    };
    const response = await this.http.request<EncryptedBody>({
      operation: 'initialize',
      method: 'POST',
      path: `/check-out/initialize/${encodeURIComponent(this.merchantId)}/${encodeURIComponent(orderId)}`,
      body,
      headers,
      ...(params.signal ? { signal: params.signal } : {}),
    });
    const data = this.open(response, 'initialize');
    const paymentReferenceId = data.paymentReferenceId;
    const challenge = data.challenge;
    if (typeof paymentReferenceId !== 'string' || !paymentReferenceId || typeof challenge !== 'string' || !challenge) {
      throw new NagadResponseError('Nagad initialize response is missing paymentReferenceId or challenge', {
        code: 'INVALID_RESPONSE',
        operation: 'initialize',
        raw: redact(data),
      });
    }
    return {
      orderId,
      paymentReferenceId,
      challenge,
      acceptDateTime: typeof data.acceptDateTime === 'string' ? data.acceptDateTime : undefined,
      dateTime,
      data,
    };
  }

  /**
   * Step 2: `POST /check-out/complete/{paymentReferenceId}`.
   * Returns `callBackUrl`, the Nagad payment page to redirect the customer to.
   */
  async complete(params: CompleteParams): Promise<CompleteResult> {
    const paymentReferenceId = assertNonEmpty(params?.paymentReferenceId, 'paymentReferenceId');
    const orderId = assertOrderId(params.orderId);
    const amount = formatAmount(params.amount);
    const challenge = assertNonEmpty(params.challenge, 'challenge');
    const callbackUrl = params.callbackUrl ?? this.callbackUrl;
    if (callbackUrl === undefined) {
      throw new NagadValidationError('callbackUrl', 'set callbackUrl in the client options or pass it for this payment');
    }
    assertCallbackUrl(callbackUrl, this.environment === 'live');
    if (params.additionalMerchantInfo !== undefined) {
      const info = params.additionalMerchantInfo;
      if (!info || typeof info !== 'object' || Array.isArray(info)) {
        throw new NagadValidationError('additionalMerchantInfo', 'must be a plain object');
      }
    }
    const headers = this.kmHeaders(params);
    const sensitive = {
      merchantId: this.merchantId,
      orderId,
      currencyCode: CURRENCY_CODE_BDT,
      amount,
      challenge,
    };
    const body = {
      ...this.seal(sensitive),
      merchantCallbackURL: callbackUrl,
      ...(params.additionalMerchantInfo ? { additionalMerchantInfo: params.additionalMerchantInfo } : {}),
    };
    const data = await this.http.request<Record<string, unknown>>({
      operation: 'complete',
      method: 'POST',
      path: `/check-out/complete/${encodeURIComponent(paymentReferenceId)}`,
      body,
      headers,
      ...(params.signal ? { signal: params.signal } : {}),
    });
    const status = typeof data.status === 'string' ? data.status : '';
    const callBackUrl = typeof data.callBackUrl === 'string' ? data.callBackUrl : '';
    if (status !== STATUS_SUCCESS || !callBackUrl) {
      throw new NagadApiError({
        code: status ? `COMPLETE_${status.toUpperCase()}` : 'INVALID_RESPONSE',
        apiMessage: typeof data.message === 'string' ? data.message : `complete returned status "${status || 'none'}"`,
        operation: 'complete',
        raw: redact(data),
      });
    }
    return { status, callBackUrl, data };
  }

  /**
   * Initialize + complete in one call. Redirect the customer to `redirectUrl`.
   */
  async createPayment(params: CreatePaymentParams): Promise<CreatePaymentResult> {
    const orderId = assertOrderId(params?.orderId);
    const amount = formatAmount(params.amount);
    // Validate the callback before anything is registered with Nagad.
    const callbackUrl = params.callbackUrl ?? this.callbackUrl;
    if (callbackUrl === undefined) {
      throw new NagadValidationError('callbackUrl', 'set callbackUrl in the client options or pass it for this payment');
    }
    assertCallbackUrl(callbackUrl, this.environment === 'live');
    const call: CallOptions = {
      ...(params.ip !== undefined ? { ip: params.ip } : {}),
      ...(params.clientType !== undefined ? { clientType: params.clientType } : {}),
      ...(params.signal ? { signal: params.signal } : {}),
    };
    const init = await this.initialize({
      ...call,
      orderId,
      ...(params.accountNumber !== undefined ? { accountNumber: params.accountNumber } : {}),
    });
    const done = await this.complete({
      ...call,
      paymentReferenceId: init.paymentReferenceId,
      orderId,
      amount,
      challenge: init.challenge,
      callbackUrl,
      ...(params.additionalMerchantInfo ? { additionalMerchantInfo: params.additionalMerchantInfo } : {}),
    });
    return { redirectUrl: done.callBackUrl, paymentReferenceId: init.paymentReferenceId, orderId, amount };
  }

  /** `GET /verify/payment/{paymentRefId}`. Read-only; retried on network and gateway errors. */
  async verifyPayment(paymentRefId: string, options: VerifyOptions = {}): Promise<VerifyPaymentResponse> {
    const ref = assertNonEmpty(paymentRefId, 'paymentRefId');
    const data = await this.http.request<Record<string, unknown>>({
      operation: 'verifyPayment',
      method: 'GET',
      path: `/verify/payment/${encodeURIComponent(ref)}`,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.retry !== undefined ? { retry: options.retry } : {}),
      ...(this.clientIp ? { headers: { 'X-KM-IP-V4': this.clientIp, 'X-KM-Client-Type': this.clientType } } : {}),
    });
    if (typeof data.status !== 'string') {
      throw new NagadResponseError('Nagad verifyPayment response has no status', {
        code: 'INVALID_RESPONSE',
        operation: 'verifyPayment',
        raw: redact(data),
      });
    }
    return data as VerifyPaymentResponse;
  }

  /**
   * Handles the customer's return to your callback URL. Parses the query,
   * then asks Nagad for the real outcome with Verify Payment, and checks the
   * merchant id, payment reference, order id and amount. The callback query
   * itself is never trusted.
   *
   * Throws `NagadMismatchError` when Nagad's record disagrees with what you
   * expected. Returns `paid: false` for any status other than `Success`.
   */
  async confirmPayment(input: CallbackInput, options: ConfirmPaymentOptions = {}): Promise<ConfirmPaymentResult> {
    const callback = parseCallback(input);
    const verifyOptions: VerifyOptions = {
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.retry !== undefined ? { retry: options.retry } : {}),
    };
    const payment = await this.verifyPayment(callback.paymentRefId, verifyOptions);
    this.assertMatches(payment, {
      paymentRefId: callback.paymentRefId,
      ...(callback.orderId !== undefined ? { callbackOrderId: callback.orderId } : {}),
      ...(options.expectedOrderId !== undefined ? { expectedOrderId: options.expectedOrderId } : {}),
      ...(options.expectedAmount !== undefined ? { expectedAmount: options.expectedAmount } : {}),
    });
    return { paid: payment.status === STATUS_SUCCESS, status: payment.status, payment, callback };
  }

  private assertMatches(
    payment: VerifyPaymentResponse,
    expect: { paymentRefId?: string; callbackOrderId?: string; expectedOrderId?: string; expectedAmount?: number | string },
  ): void {
    const raw = redact(payment);
    if (payment.merchantId !== undefined && String(payment.merchantId) !== this.merchantId) {
      throw new NagadMismatchError('merchantId', this.merchantId, String(payment.merchantId), raw);
    }
    if (expect.paymentRefId !== undefined && payment.paymentRefId !== undefined && payment.paymentRefId !== expect.paymentRefId) {
      throw new NagadMismatchError('paymentRefId', expect.paymentRefId, payment.paymentRefId, raw);
    }
    if (expect.callbackOrderId !== undefined && payment.orderId !== expect.callbackOrderId) {
      throw new NagadMismatchError('orderId', expect.callbackOrderId, payment.orderId, raw);
    }
    if (expect.expectedOrderId !== undefined && payment.orderId !== expect.expectedOrderId) {
      throw new NagadMismatchError('orderId', expect.expectedOrderId, payment.orderId, raw);
    }
    if (expect.expectedAmount !== undefined) {
      const expected = formatAmount(expect.expectedAmount, 'expectedAmount');
      let same: boolean;
      try {
        same = payment.amount !== undefined && payment.amount !== null && toPaisa(String(payment.amount)) === toPaisa(expected);
      } catch {
        same = false;
      }
      if (!same) {
        throw new NagadMismatchError('amount', expected, payment.amount === undefined ? undefined : String(payment.amount), raw);
      }
    }
  }

  /**
   * **Experimental.** Refunds (cancels) a successful payment with
   * `POST /purchase/cancel`. This endpoint is not in any public Nagad
   * document; its shape comes from one community package and must be
   * confirmed with Nagad before use. Start with `dryRun: true`.
   *
   * Looks the payment up with Verify Payment first, refuses anything that is
   * not `Success` or a refund larger than the payment, and blocks a second
   * refund with the same `referenceNo` (see `refundStore`). Never retried.
   */
  async refund(params: RefundParams): Promise<RefundResult> {
    const paymentRefId = assertNonEmpty(params?.paymentRefId, 'paymentRefId');
    const referenceNo = params.referenceNo ?? this.randomReference(10);
    if (!/^[A-Za-z0-9]+$/.test(referenceNo)) {
      throw new NagadValidationError('referenceNo', 'may only contain letters and digits');
    }
    const referenceMessage = params.referenceMessage ?? 'Requested for refund';
    if (typeof referenceMessage !== 'string' || /[<>]/.test(referenceMessage)) {
      throw new NagadValidationError('referenceMessage', 'must be plain text without < or >');
    }

    const payment = await this.verifyPayment(paymentRefId, params.signal ? { signal: params.signal } : {});
    if (String(payment.merchantId) !== this.merchantId) {
      throw new NagadMismatchError('merchantId', this.merchantId, String(payment.merchantId), redact(payment));
    }
    if (payment.status !== STATUS_SUCCESS) {
      throw new NagadValidationError('paymentRefId', `payment status is "${payment.status}", only Success payments can be refunded`);
    }
    const originalAmount = String(payment.amount);
    const cancelAmount = params.amount === undefined ? formatAmount(originalAmount) : formatAmount(params.amount);
    if (toPaisa(cancelAmount) > toPaisa(originalAmount)) {
      throw new NagadValidationError('amount', `refund ${cancelAmount} is larger than the payment amount ${originalAmount}`);
    }

    const request: RefundRequestPreview = {
      method: 'POST',
      path: `/purchase/cancel?paymentRefId=${encodeURIComponent(payment.paymentRefId ?? paymentRefId)}&orderId=${encodeURIComponent(payment.orderId)}`,
      payload: {
        merchantId: this.merchantId,
        originalRequestDate: this.originalRequestDate(payment),
        originalAmount,
        cancelAmount,
        referenceNo,
        referenceMessage,
      },
    };
    if (params.dryRun) return { dryRun: true, request, payment };

    const headers = this.kmHeaders({});
    const lockKey = `${paymentRefId}:${referenceNo}`;
    if (!(await this.refundStore.acquire(lockKey, REFUND_LOCK_TTL_MS))) {
      throw new NagadDuplicateRefundError(referenceNo);
    }
    const sealed = this.seal(request.payload);
    let body: EncryptedBody;
    try {
      body = await this.http.request<EncryptedBody>({
        operation: 'refund',
        method: 'POST',
        path: request.path,
        body: { sensitiveDataCancelRequest: sealed.sensitiveData, signature: sealed.signature },
        headers,
        retry: false,
        ...(params.signal ? { signal: params.signal } : {}),
      });
    } catch (error) {
      // A definite rejection means nothing was refunded; allow a corrected retry.
      // Timeouts and network errors keep the lock: the outcome is unknown.
      if (error instanceof NagadApiError || error instanceof NagadValidationError) {
        await this.refundStore.release(lockKey);
      }
      throw error;
    }
    const data = typeof body.sensitiveData === 'string' ? this.open(body, 'refund') : body;
    return { dryRun: false, request, payment, data };
  }

  /** `YYYYMMDD` of the original order, falling back to today in Dhaka. Unverified field semantics. */
  private originalRequestDate(payment: VerifyPaymentResponse): string {
    const source = payment.orderDateTime ?? payment.issuerPaymentDateTime;
    const m = typeof source === 'string' ? /^(\d{4})-?(\d{2})-?(\d{2})/.exec(source) : null;
    if (m) return `${m[1]}${m[2]}${m[3]}`;
    return formatDhakaDateTime(this.now()).slice(0, 8);
  }

  private randomReference(length: number): string {
    const bytes = this.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i++) out += ALNUM[(bytes[i] ?? 0) % ALNUM.length];
    return out;
  }
}
