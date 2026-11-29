// Look up a payment by its reference id (for reconciliation jobs).
//   node --env-file=.env examples/verify-payment.mjs <paymentRefId>
import { NagadClient } from 'nagad-payment-ts';

const ref = process.argv[2];
if (!ref) {
  console.error('usage: node examples/verify-payment.mjs <paymentRefId>');
  process.exit(1);
}

const nagad = new NagadClient({
  environment: process.env.NAGAD_ENV === 'live' ? 'live' : 'sandbox',
  merchantId: process.env.NAGAD_MERCHANT_ID,
  merchantPrivateKey: process.env.NAGAD_MERCHANT_PRIVATE_KEY,
  nagadPublicKey: process.env.NAGAD_PUBLIC_KEY,
  clientIp: process.env.NAGAD_CLIENT_IP,
});

const payment = await nagad.verifyPayment(ref);
console.log({
  orderId: payment.orderId,
  amount: payment.amount,
  status: payment.status,
  statusCode: payment.statusCode,
  issuerPaymentRefNo: payment.issuerPaymentRefNo,
});
