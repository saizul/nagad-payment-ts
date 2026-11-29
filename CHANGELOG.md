# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-11-29

### Added

- `NagadClient` with `initialize()`, `complete()`, `createPayment()` (both steps), `verifyPayment()` and
  `confirmPayment()` for the callback.
- RSA PKCS#1 v1.5 encryption of `sensitiveData` with the Nagad public key and SHA256withRSA signing with the
  merchant key, using only `node:crypto`.
- Verification of the signature on encrypted Nagad responses (`responseSignatures: 'strict' | 'warn' | 'off'`).
- Pure TypeScript PKCS#1 v1.5 decryption fallback for Node builds that refuse `RSA_PKCS1_PADDING` in
  `privateDecrypt`.
- Key loading from PEM (PKCS#8, PKCS#1, SPKI), bare base64 from the merchant portal, escaped `\n` env values or
  `KeyObject`.
- `parseCallback()` for the callback query and `confirmPayment()` that checks merchant id, payment reference,
  order id and amount against Verify Payment.
- Typed errors: `NagadApiError` (with community-sourced hints for known `reason` codes), `NagadValidationError`,
  `NagadConfigError`, `NagadNetworkError`, `NagadTimeoutError`, `NagadResponseError`, `NagadCryptoError`,
  `NagadSignatureError`, `NagadMismatchError`, `NagadDuplicateRefundError`.
- Retries with exponential backoff and jitter for Verify Payment only; initialize, complete and refund are
  never retried.
- Experimental `refund()` (`POST /purchase/cancel`) with `dryRun`, amount checks and a duplicate-refund guard
  with a pluggable store.
- Sandbox and live base URLs, `X-KM-*` headers, Dhaka-time `dateTime`, amount normalization.
- ESM and CommonJS builds with type declarations; zero runtime dependencies.
- Express and Next.js App Router examples.

[Unreleased]: https://github.com/saizul/nagad-payment-ts/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/saizul/nagad-payment-ts/releases/tag/v0.1.0
