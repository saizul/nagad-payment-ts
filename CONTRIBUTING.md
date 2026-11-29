# Contributing

Thanks for helping improve nagad-payment-ts. Bug reports, documentation fixes and pull requests are all welcome,
including from first-time contributors.

## Development setup

```bash
git clone https://github.com/saizul/nagad-payment-ts.git
cd nagad-payment-ts
npm ci
npm run typecheck
npm run lint
npm test
npm run build && npm run test:dist
```

Node.js 20 or newer is required. No Nagad account is needed: the tests run against an in-memory fake gateway that
does real RSA encryption, decryption and signing with key pairs generated at test time.

## Project layout

| Path | Purpose |
| --- | --- |
| `src/client.ts` | `NagadClient`: initialize, complete, verify, confirm, refund |
| `src/crypto.ts` | Key loading, RSA PKCS#1 v1.5 encrypt/decrypt (with BigInt fallback), SHA256withRSA |
| `src/http.ts` | fetch wrapper: headers, timeout, backoff, logging |
| `src/errors.ts`, `src/error-codes.ts` | Error classes and known `reason` codes |
| `src/callback.ts` | Callback query parsing |
| `src/validation.ts`, `src/redact.ts` | Input checks and log redaction |
| `src/refund-store.ts` | Duplicate-refund guard storage |
| `test/helpers/fake-nagad.ts` | The fake gateway used by the tests |
| `examples/` | Express, Next.js and script examples |

## Ground rules

- **Do not invent API details.** Nagad's merchant documentation is not public. Every endpoint, header and field must
  be traceable to a source (Nagad's sample code, a public integration, or your own sandbox testing that you describe).
  If you cannot confirm something, make it configurable and list it under "Verification status" in the README.
- **No real secrets.** Never commit keys, merchant ids, wallet numbers or captured `sensitiveData`. Tests generate
  their own keys. CI runs on public infrastructure.
- **Money-moving calls are never retried blindly.** Changes to retry behaviour for complete or refund need a test that
  proves no duplicate request is sent.
- **Zero runtime dependencies.** Development dependencies are fine.
- **Tests for every change.** `npm test` must pass on Node 20, 22 and 24.
- **Changelog.** Add a line under `[Unreleased]` in `CHANGELOG.md`.

## Good first issues

These are scoped so you can finish one in an evening. Comment on the issue (or open one) before you start.

1. **Bangla error hints.** Add a `hintBn` next to `hint` in `src/error-codes.ts` for the known codes.
2. **More known error codes.** If you have hit a `reason` code in the sandbox that is not in `KNOWN_ERROR_CODES`, add
   it with the message you saw and a test.
3. **Fastify example.** Port `examples/express-checkout.mjs` to Fastify.
4. **NestJS example.** A small module and controller that wrap `NagadClient`.
5. **Redis refund store.** An example `RefundStore` in `examples/` using `SET key 1 NX PX ttl`.
6. **`isTerminalStatus()` helper.** Export a helper that tells whether a Verify Payment status will not change
   again, with tests.
7. **Callback URL builder test cases.** Add tests for callbacks that arrive with extra parameters you put in the
   callback URL yourself (for example `?order=...` before Nagad's parameters).
8. **Typedoc site.** Generate API docs with typedoc and publish them with GitHub Pages.
9. **Benchmark the BigInt fallback.** Add a script that compares `forceFallback: true` with native decryption and
   document the numbers in the README.
10. **Reconciliation example.** A script that verifies every pending order older than 15 minutes.

## Commit messages

Short imperative subject line (`Add Fastify example`, `Fix amount check for integer amounts`), with details in the
body when needed.

## Releasing (maintainers)

1. Update the version in `package.json` and `src/version.ts`, and move `[Unreleased]` entries in `CHANGELOG.md`.
2. Tag `vX.Y.Z` and publish a GitHub release. The `Release` workflow tests, builds and attaches the `npm pack`
   tarball to the release.
