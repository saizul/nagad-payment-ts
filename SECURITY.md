# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | yes |

## Reporting a vulnerability

Please do **not** open a public issue for security problems.

Report privately through
[GitHub private vulnerability reporting](https://github.com/saizul/nagad-payment-ts/security/advisories/new).
Include the affected version, a description, steps to reproduce and the impact you expect. You should get a reply
within 7 days. Once a fix is released, the advisory is published with credit to the reporter unless you prefer
otherwise.

Never include merchant private keys, Nagad public keys tied to your account, merchant ids, wallet numbers or
undecrypted `sensitiveData` in a report. If a merchant private key may have been exposed, generate a new key pair in
the Nagad merchant portal and upload the new public key before anything else.

## Scope

In scope: anything in this package that could let an attacker mark an unpaid order as paid, refund money, read or
leak key material or customer data, or bypass the response signature check.

Out of scope: the Nagad gateway itself, your merchant account settings, and integrations that skip
`confirmPayment()` / `verifyPayment()` and trust the callback query.

## Hardening notes for users

- Keep keys in environment variables or a secrets manager, never in the repository.
- Leave `responseSignatures` at `'strict'` unless Nagad confirms a different signing scheme for your account.
- Fulfil orders only after `confirmPayment()` returns `paid: true` with `expectedAmount` set.
