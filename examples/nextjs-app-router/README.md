# Next.js App Router example

Copy `lib/nagad.ts` and the two route handlers into your app, install the SDK, and set the variables from
[`.env.example`](../../.env.example) in `.env.local`.

```bash
npm install nagad-payment-ts server-only
```

- `POST /api/nagad/checkout` starts a payment and returns the Nagad page URL; redirect the browser to it.
- `GET /api/nagad/callback` is the `NAGAD_CALLBACK_URL`. It confirms the payment with Verify Payment before marking
  the order paid.

Both routes set `runtime = 'nodejs'` because the SDK uses `node:crypto`.
