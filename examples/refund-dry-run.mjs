// EXPERIMENTAL: preview a refund request without sending it.
//   node --env-file=.env examples/refund-dry-run.mjs <paymentRefId> [amount]
//
// The refund endpoint is not publicly documented. Confirm it with Nagad
// before removing dryRun.
import { NagadClient } from 'nagad-payment-ts';

const [ref, amount] = process.argv.slice(2);
if (!ref) {
  console.error('usage: node examples/refund-dry-run.mjs <paymentRefId> [amount]');
  process.exit(1);
}

const nagad = new NagadClient({
  environment: process.env.NAGAD_ENV === 'live' ? 'live' : 'sandbox',
  merchantId: process.env.NAGAD_MERCHANT_ID,
  merchantPrivateKey: process.env.NAGAD_MERCHANT_PRIVATE_KEY,
  nagadPublicKey: process.env.NAGAD_PUBLIC_KEY,
  clientIp: process.env.NAGAD_CLIENT_IP,
});

const preview = await nagad.refund({
  paymentRefId: ref,
  ...(amount ? { amount } : {}),
  referenceNo: `RF${Date.now()}`,
  dryRun: true,
});
console.log(JSON.stringify(preview.request, null, 2));
