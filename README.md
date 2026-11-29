# nagad-payment-ts

A typed TypeScript SDK with zero dependencies for the **Nagad** (Bangladesh) online payment gateway. It handles the
RSA encryption and signing, verifies callbacks, and its errors tell you what to fix.

[![CI](https://github.com/saizul/nagad-payment-ts/actions/workflows/ci.yml/badge.svg)](https://github.com/saizul/nagad-payment-ts/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/saizul/nagad-payment-ts?sort=semver)](https://github.com/saizul/nagad-payment-ts/releases)
[![License: MIT](https://img.shields.io/github/license/saizul/nagad-payment-ts)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/saizul/nagad-payment-ts?style=social)](https://github.com/saizul/nagad-payment-ts/stargazers)
![node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)
![module](https://img.shields.io/badge/module-ESM%20%2B%20CJS-blue)
![dependencies](https://img.shields.io/badge/runtime%20dependencies-0-blue)

Nagad's checkout takes two steps: **initialize**, then **complete**. Each request carries a JSON payload encrypted
with Nagad's RSA public key and signed with your merchant key. Nagad's response is encrypted with your public key,
and you have to echo back a challenge it sends. After payment the customer returns to your site through an unsigned
redirect that anyone can forge. This SDK handles the crypto, checks the response signature, and confirms every
payment server-to-server before you ship anything.

> **Read [Verification status](#verification-status) before going live.** Nagad does not publish its merchant API
> documentation. Merchants get it during onboarding. This SDK follows Nagad's PHP sample code as several
> independent open-source integrations redistribute it, and it is tested against a fake gateway that uses real
> RSA. It has not been tested against the live Nagad API.

## Contents

- [Features](#features)
- [Install](#install)
- [Quick start](#quick-start)
- [Payment flow](#payment-flow)
- [API reference](#api-reference)
- [Configuration](#configuration)
- [Errors](#errors)
- [Retries, timeouts and idempotency](#retries-timeouts-and-idempotency)
- [Keys](#keys)
- [Examples](#examples)
- [Verification status](#verification-status)
- [FAQ](#faq)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## Features

- **Full checkout flow.** `initialize()` and `complete()` are exposed separately. `createPayment()` runs both and
  returns the URL to redirect to.
- **Crypto done for you.** RSA PKCS#1 v1.5 encryption of `sensitiveData` with the Nagad key, SHA256withRSA
  signatures with your key, and decryption of Nagad's responses. Only `node:crypto` is used.
- **Response signature check.** The signature on each encrypted Nagad response is verified with the Nagad public
  key. The mode is `strict` by default, and `warn` and `off` are available.
- **Callback verification.** `confirmPayment()` parses the callback query and calls Verify Payment. It then checks
  merchant id, payment reference, order id and **amount**, and returns `paid: true` only when every check passes.
  The callback's own `status=Success` is never trusted.
- **Payment status.** `verifyPayment()` is fully typed. Nagad masks the customer wallet number, and the SDK keeps
  that mask in logs and errors.
- **Experimental refund.** `refund()` calls `POST /purchase/cancel` and supports `dryRun`. It refuses unpaid
  payments and refunds larger than the payment, and a guard blocks a second refund with the same reference.
- **Sandbox and live.** Both base URLs are built in, and `baseUrl` overrides them. Live mode requires https callback
  URLs.
- **Typed errors.** `NagadApiError` carries Nagad's `reason` code, `message`, `devMessage` and a hint for known
  codes. There are also separate errors for validation, config, network, timeout, crypto, signature, mismatch and
  duplicate refunds.
- **Safe retries.** Verify Payment retries with exponential backoff and jitter. Initialize, complete and refund are
  never retried blindly.
- **Key loading that just works.** PEM (PKCS#8, PKCS#1, SPKI), the bare base64 string the merchant portal gives you,
  env vars with escaped `\n`, or a `KeyObject`.
- **Works on older OpenSSL builds.** Some Node builds refuse `RSA_PKCS1_PADDING` in `privateDecrypt` since the
  CVE-2023-46809 fix. On those builds the SDK falls back to a built-in BigInt implementation.
- **Redacted logging.** The optional structured logger never sees keys, encrypted payloads, signatures, challenges or
  full wallet numbers.
- **ESM and CommonJS** builds with type declarations. Node 20 or newer.

## Install

```bash
npm install nagad-payment-ts
```

Requires Node.js 20 or newer. The SDK uses `node:crypto`, so it runs in Node (including Next.js route handlers with
`runtime = 'nodejs'`), not in browsers or Edge runtimes.

## Quick start

```ts
import { NagadClient } from 'nagad-payment-ts';

const nagad = new NagadClient({
  environment: 'sandbox', // or 'live'
  merchantId: process.env.NAGAD_MERCHANT_ID!,
  merchantNumber: process.env.NAGAD_MERCHANT_NUMBER, // optional
  merchantPrivateKey: process.env.NAGAD_MERCHANT_PRIVATE_KEY!, // PEM or bare base64
  nagadPublicKey: process.env.NAGAD_PUBLIC_KEY!, // the "PG public key" from Nagad
  callbackUrl: 'https://shop.example.com/nagad/callback',
  clientIp: process.env.NAGAD_CLIENT_IP!, // sent as X-KM-IP-V4
});

// 1. Start a payment and redirect the customer.
const { redirectUrl } = await nagad.createPayment({ orderId: 'ORD1001', amount: 250 });

// 2. On GET /nagad/callback, confirm with Nagad before fulfilling.
const result = await nagad.confirmPayment(req.query, { expectedAmount: 250, expectedOrderId: 'ORD1001' });
if (result.paid) {
  // mark the order paid; store result.payment.issuerPaymentRefNo
}
```

## Payment flow

```text
Your server                                        Nagad
-----------                                        -----
initialize(orderId)  -- POST /check-out/initialize/{merchantId}/{orderId} -->
                         sensitiveData = RSA(Nagad pub){merchantId, datetime, orderId, challenge}
                         signature     = SHA256withRSA(merchant priv)
                     <-- sensitiveData = RSA(merchant pub){paymentReferenceId, challenge, acceptDateTime}
                         signature     (checked with the Nagad public key)
complete(...)        -- POST /check-out/complete/{paymentReferenceId} -->
                         sensitiveData = {merchantId, orderId, currencyCode: "050", amount, challenge}
                         merchantCallbackURL, additionalMerchantInfo
                     <-- { status: "Success", callBackUrl }
redirect customer    --> callBackUrl (Nagad payment page)
                     <-- browser redirect to merchantCallbackURL?payment_ref_id=...&status=...&order_id=...
confirmPayment(query) -- GET /verify/payment/{paymentRefId} -->
                     <-- { status, amount, orderId, merchantId, issuerPaymentRefNo, ... }
```

## API reference

### `new NagadClient(options)`

See [Configuration](#configuration). The constructor validates everything and throws `NagadConfigError` on bad
input, so misconfiguration fails at boot rather than at the first payment.

### `createPayment(params): Promise<CreatePaymentResult>`

Runs `initialize()` and `complete()`.

| Param | Type | Notes |
| --- | --- | --- |
| `orderId` | `string` | Letters and digits only. Nagad rejects duplicates on the same day. |
| `amount` | `number \| string` | BDT, at most 2 decimals. Normalized to `"250.00"`. |
| `callbackUrl` | `string?` | Overrides the client default. |
| `additionalMerchantInfo` | `object?` | Shown on the Nagad page (`serviceName`, `serviceLogoURL`, ...). |
| `accountNumber` | `string?` | Overrides `merchantNumber`. |
| `ip`, `clientType`, `signal` | | Per-call `X-KM-IP-V4`, `X-KM-Client-Type`, `AbortSignal`. |

Returns `{ redirectUrl, paymentReferenceId, orderId, amount }`.

### `initialize(params): Promise<InitializeResult>`

`POST /check-out/initialize/{merchantId}/{orderId}`. Returns `{ paymentReferenceId, challenge, acceptDateTime,
dateTime, orderId, data }`, where `data` is the full decrypted payload.

### `complete(params): Promise<CompleteResult>`

`POST /check-out/complete/{paymentReferenceId}` with `{ paymentReferenceId, orderId, amount, challenge,
callbackUrl?, additionalMerchantInfo? }`. Returns `{ status: 'Success', callBackUrl, data }`, or throws
`NagadApiError`.

### `verifyPayment(paymentRefId, options?): Promise<VerifyPaymentResponse>`

`GET /verify/payment/{paymentRefId}`. It is read-only and retried on network errors and 502/503/504.

```ts
interface VerifyPaymentResponse {
  merchantId: string;
  orderId: string;
  paymentRefId: string;
  amount: string;
  clientMobileNo: string | null; // masked by Nagad
  merchantMobileNo: string | null;
  orderDateTime: string | null;
  issuerPaymentDateTime: string | null;
  issuerPaymentRefNo: string | null;
  additionalMerchantInfo: unknown;
  status: 'Success' | 'Aborted' | 'Cancelled' | 'Failed' | 'Pending' | string;
  statusCode: string;
  cancelIssuerDateTime: string | null;
  cancelIssuerRefNo: string | null;
}
```

### `confirmPayment(callback, options?): Promise<ConfirmPaymentResult>`

The callback handler. `callback` can be a full URL, a query string, `URLSearchParams`, a `URL`, or Express's
`req.query`. It calls Verify Payment and throws `NagadMismatchError` when Nagad's record has a different merchant id,
payment reference, order id (from the callback or `expectedOrderId`) or amount (`expectedAmount`). It returns
`{ paid, status, payment, callback }`, and `paid` is true only for `status === 'Success'`.

### `refund(params): Promise<RefundResult>` (experimental)

`POST /purchase/cancel?paymentRefId=...&orderId=...` with an encrypted `sensitiveDataCancelRequest` of `{ merchantId,
originalRequestDate, originalAmount, cancelAmount, referenceNo, referenceMessage }`. Read the
[verification status](#verification-status) first. Always start with `dryRun: true`:

```ts
const preview = await nagad.refund({ paymentRefId, amount: 100, referenceNo: 'RF1001', dryRun: true });
console.log(preview.request); // nothing was sent except a Verify Payment lookup
```

Before sending, the SDK looks up the payment and checks that the status is `Success` and that the refund is not larger
than the payment. It also records `paymentRefId:referenceNo` in the `refundStore`, so a second call with the same
reference throws `NagadDuplicateRefundError`. If Nagad rejects the refund, the record is released so you can retry
with corrected input. A timeout leaves the record in place, because the outcome is unknown; check with Nagad before
you retry.

### Helpers

| Export | Purpose |
| --- | --- |
| `parseCallback(input)` | Parse `merchant`, `order_id`, `payment_ref_id`, `status`, `status_code`, `message`, `payment_dt`, `issuer_payment_ref`. |
| `callbackClaimsSuccess(params)` | `true` if the callback *claims* success. A hint only; it is not proof. |
| `formatAmount(value)` | `99.5` -> `"99.50"`; rejects negatives, zero and sub-paisa values. |
| `encryptForNagad`, `decryptFromNagad`, `signWithMerchantKey`, `verifyNagadSignature` | The low-level crypto, if you build requests yourself. |
| `loadPrivateKey`, `loadPublicKey` | Key parsing used by the client. |
| `formatDhakaDateTime(date)` | `YYYYMMDDHHmmss` in UTC+06:00. |
| `BASE_URLS`, `CURRENCY_CODE_BDT`, `DEFAULT_API_VERSION`, `CLIENT_TYPES` | Constants. |
| `MemoryRefundStore`, `RefundStore` | Duplicate-refund guard storage. |
| `redact`, `maskWallet` | Redaction helpers. |

## Configuration

| Option | Default | Description |
| --- | --- | --- |
| `merchantId` | required | Digits, from the merchant portal. |
| `merchantPrivateKey` | required | Your RSA private key. Its public half must be uploaded to Nagad. |
| `nagadPublicKey` | required | Nagad's gateway public key. |
| `merchantNumber` | - | Sent as `accountNumber` on initialize. |
| `environment` | `'sandbox'` | `'sandbox'` or `'live'`. |
| `baseUrl` | from `environment` | Use this if Nagad gives you a different host. |
| `callbackUrl` | - | Default `merchantCallbackURL`. Must be https in live mode. |
| `clientIp` | - | IPv4 for `X-KM-IP-V4`. Required unless you pass `ip` per call. |
| `clientType` | `'PC_WEB'` | `X-KM-Client-Type`. |
| `apiVersion` | `'v-0.2.0'` | `X-KM-Api-Version`. |
| `responseSignatures` | `'strict'` | `'strict'` throws `NagadSignatureError`, `'warn'` logs, `'off'` skips. |
| `timeoutMs` | `30000` | Per request. |
| `retry` | `{ retries: 2, baseDelayMs: 500, maxDelayMs: 8000, factor: 2, jitter: true }` | Applies to Verify Payment only. |
| `logger` | - | `(entry: LogEntry) => void`. Entries hold the operation, path without query, status, duration and code. |
| `refundStore` | in memory | Shared store (Redis, database) when you run several processes. |
| `fetch` | `globalThis.fetch` | Inject for tests or proxies. |

Base URLs:

| Environment | Base URL |
| --- | --- |
| sandbox | `http://sandbox.mynagad.com:10080/remote-payment-gateway-1.0/api/dfs` |
| live | `https://api.mynagad.com/api/dfs` |

The sandbox is plain HTTP on port 10080. That is how every published integration uses it. Live calls use https.

## Errors

Everything the SDK throws extends `NagadError`, which has `code`, `operation`, `httpStatus`, a redacted `raw` body and
`retryable`.

| Class | When | Typical `code` |
| --- | --- | --- |
| `NagadApiError` | Nagad answered `{ reason, message, devMessage? }`, or complete returned a status other than `Success` | `16_0006_083`, `COMPLETE_FAILED` |
| `NagadValidationError` | Bad input, caught before any request | `VALIDATION_ERROR` |
| `NagadConfigError` | Bad constructor options or unreadable keys | `CONFIG_ERROR` |
| `NagadNetworkError` | DNS, TCP or TLS failure | `NETWORK_ERROR` |
| `NagadTimeoutError` | No response within `timeoutMs`; outcome unknown | `TIMEOUT` |
| `NagadResponseError` | Empty or non-JSON body, or HTTP error without `reason` | `INVALID_RESPONSE`, `HTTP_502` |
| `NagadCryptoError` | Encrypt or decrypt failed (wrong key, payload too large) | `CRYPTO_ERROR` |
| `NagadSignatureError` | Response signature did not verify | `INVALID_SIGNATURE` |
| `NagadMismatchError` | Verify Payment disagrees with your order | `AMOUNT_MISMATCH`, `ORDER_ID_MISMATCH`, ... |
| `NagadDuplicateRefundError` | Same `referenceNo` already used | `DUPLICATE_REFUND` |

`NagadApiError.hint` explains the known codes below. They come from a community integration guide and are
unverified:

| Code | Meaning | Usual fix |
| --- | --- | --- |
| `16_0006_058` | Failed to verify signature | Wrong merchant key, or its public half was not uploaded to the portal. |
| `16_0006_059` | Invalid sensitive data | Wrong field names, or encrypted with the wrong key. |
| `16_0006_064` | Mandatory header missing | Set `clientIp`. |
| `16_0006_068` | Invalid order id | Use letters and digits only. |
| `16_0006_083` | Duplicate order id in the same day | Generate a new order id for each attempt. |

## Retries, timeouts and idempotency

- **Verify Payment** is a GET with no side effects. It is retried up to `retry.retries` times on network errors and
  502/503/504.
- **Initialize** is not retried. If a timed-out request still registered the order id, a retry would fail as a
  duplicate (`16_0006_083`). Start again with a fresh order id instead.
- **Complete** is not retried. Nothing is charged until the customer pays on Nagad's page, so after a failure run
  `createPayment()` again with a new order id.
- **Refund** is never retried, and the duplicate-refund guard stops a second identical request. Use a stable
  `referenceNo` such as your refund row id.
- **Callbacks** can arrive more than once (refresh, back button). `confirmPayment()` is read-only, so calling it
  again is safe. Make your own "mark paid" step idempotent, for example by checking the order is still pending.

Override the decision per call with `verifyPayment(ref, { retry: false })`.

## Keys

The merchant portal issues a merchant key pair. You upload the public half to the portal, and Nagad sends you its
gateway public key. You can pass keys in any of these forms:

```ts
merchantPrivateKey: fs.readFileSync('keys/merchant-private.pem', 'utf8'), // PEM file
merchantPrivateKey: process.env.NAGAD_MERCHANT_PRIVATE_KEY,              // bare base64 or PEM with \n escapes
merchantPrivateKey: crypto.createPrivateKey(pem),                         // KeyObject
```

Keep keys out of the repository. `.gitignore` already excludes `.env*` (except `.env.example`).

## Examples

| File | What it shows |
| --- | --- |
| [`examples/express-checkout.mjs`](examples/express-checkout.mjs) | Express checkout and callback with an amount check |
| [`examples/nextjs-app-router/`](examples/nextjs-app-router) | Next.js App Router route handlers (`app/api/nagad/...`) |
| [`examples/verify-payment.mjs`](examples/verify-payment.mjs) | Look up a payment for reconciliation |
| [`examples/refund-dry-run.mjs`](examples/refund-dry-run.mjs) | Preview an experimental refund |
| [`examples/commonjs.cjs`](examples/commonjs.cjs) | Using the CommonJS build |

## Verification status

Nagad shares its merchant API specification privately during onboarding. Here is where each part of this SDK comes
from:

| Item | Source | Confidence |
| --- | --- | --- |
| Base URLs (sandbox and live) | Identical in the six PHP/Laravel/WordPress integrations reviewed | High |
| Initialize path, body (`accountNumber`, `dateTime`, `sensitiveData`, `signature`) and sensitive fields (`merchantId`, `datetime`, `orderId`, `challenge`) | Nagad's PHP sample as redistributed by those packages | High |
| Complete path, sensitive fields (`merchantId`, `orderId`, `currencyCode: "050"`, `amount`, `challenge`), `merchantCallbackURL`, `additionalMerchantInfo`, `{ status, callBackUrl }` | Same | High |
| RSA PKCS#1 v1.5 encryption, SHA256withRSA signatures, base64 | Same (`openssl_public_encrypt`, `openssl_sign(..., OPENSSL_ALGO_SHA256)`) | High |
| Headers `X-KM-Api-Version: v-0.2.0`, `X-KM-IP-V4`, `X-KM-Client-Type: PC_WEB` | Same | High |
| Verify Payment path and response fields | Packages plus a published sample response | High |
| Callback query parameters, `status_code=00_0000_000` for success | Published sample callback URLs | High |
| Error body `{ reason, message, devMessage }` | Error handling in several packages | Medium |
| Response signature is SHA256withRSA over the decrypted plaintext, using the Nagad key | One community guide. Nagad's sample does not check it | Medium. Use `responseSignatures: 'warn'` if your sandbox disagrees, and please open an issue |
| Whether `X-KM-IP-V4` is the customer's IP or your server's whitelisted IP | Samples disagree | Unverified. Both are supported (`clientIp` or per-call `ip`) |
| Client types other than `PC_WEB` | One package | Unverified |
| Status values other than `Success` and `Aborted` | Not documented publicly | Unverified |
| Error code meanings in the table above | One community guide | Unverified |
| **Refund** (`/purchase/cancel`, `sensitiveDataCancelRequest`, payload fields, encrypted response) | **One** community package (codeboxr/nagad) | **Unverified.** Experimental; use `dryRun` and confirm with Nagad |
| `originalRequestDate` = date of the original order | Inferred from the field name; the package sends today's date | Unverified |

If you have access to the official specification and can confirm or correct any row, a pull request (without
confidential material) is very welcome.

## FAQ

**Do I need a Nagad merchant account to try this?**
For the real sandbox, yes: Nagad issues sandbox merchant ids, keys and test wallets. You can run the test suite and
read the code without one.

**The callback says `status=Success`. Why not trust it?**
It is a browser redirect without a signature. Anyone can open your callback URL with `status=Success`.
`confirmPayment()` asks Nagad directly and compares the amount and order.

**I get `16_0006_058` (Failed to verify signature).**
Nagad could not verify your signature. Make sure `merchantPrivateKey` is the private half of the public key uploaded
in the merchant portal, and that you did not swap the two keys.

**I get `NagadSignatureError`.**
Nagad's response signature did not verify with `nagadPublicKey`. Check that you configured the gateway ("PG")
public key and not your own. If it still fails in the sandbox, set `responseSignatures: 'warn'` and open an issue.

**Can I use this in the browser or in an Edge function?**
No. It needs `node:crypto`, and your private key must never reach a browser.

**Does it work with Bun or Deno?**
They are not tested. Both provide most of `node:crypto`, and reports are welcome.

**What about Nagad's tokenized or recurring payments?**
They are not covered. This SDK implements the hosted checkout only.

## Roadmap

- Confirm the refund API and response signature scheme with Nagad, then drop the "experimental" label.
- Bangla error hints (`hintBn`).
- A small reconciliation helper for orders left pending.
- Fastify and NestJS examples.
- Typedoc API site.

Good first issues are listed in [CONTRIBUTING.md](CONTRIBUTING.md#good-first-issues).

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, the test fake and the rules
about unverified API details. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md), and report security problems
privately as described in [SECURITY.md](SECURITY.md).

This is an independent open-source project. It is not affiliated with or endorsed by Nagad Ltd.

## License

[MIT](LICENSE) (c) Saizul Amin
