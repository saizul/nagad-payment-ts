// Express checkout: start a payment, then confirm it on the callback.
//
//   npm install express nagad-payment-ts
//   node --env-file=.env examples/express-checkout.mjs
//
// Orders live in a Map here; use your database in production.
import express from 'express';
import { NagadClient, NagadMismatchError, isNagadError } from 'nagad-payment-ts';

const nagad = new NagadClient({
  environment: process.env.NAGAD_ENV === 'live' ? 'live' : 'sandbox',
  merchantId: process.env.NAGAD_MERCHANT_ID,
  merchantNumber: process.env.NAGAD_MERCHANT_NUMBER,
  merchantPrivateKey: process.env.NAGAD_MERCHANT_PRIVATE_KEY,
  nagadPublicKey: process.env.NAGAD_PUBLIC_KEY,
  callbackUrl: process.env.NAGAD_CALLBACK_URL,
  clientIp: process.env.NAGAD_CLIENT_IP,
  logger: (entry) => console.log('[nagad]', entry.level, entry.event, entry.operation, entry.code ?? ''),
});

const orders = new Map(); // orderId -> { amount, status }
const app = express();

app.post('/checkout', express.json(), async (req, res) => {
  // Order ids: letters and digits only, unique per day.
  const orderId = `ORD${Date.now()}`;
  const amount = '250.00'; // Always compute the price on the server.
  orders.set(orderId, { amount, status: 'pending' });
  try {
    const { redirectUrl } = await nagad.createPayment({
      orderId,
      amount,
      additionalMerchantInfo: { serviceName: 'Demo Shop' },
    });
    res.json({ redirectUrl });
  } catch (error) {
    console.error(error);
    res.status(502).json({ error: isNagadError(error) ? error.code : 'NAGAD_UNAVAILABLE' });
  }
});

app.get('/nagad/callback', async (req, res) => {
  const orderId = typeof req.query.order_id === 'string' ? req.query.order_id : '';
  const order = orders.get(orderId);
  if (!order) return res.status(404).send('Unknown order');
  if (order.status === 'paid') return res.redirect(`/orders/${orderId}`); // replayed callback

  try {
    // Never trust the callback query: confirmPayment asks Nagad and checks amount and order.
    const result = await nagad.confirmPayment(req.query, { expectedAmount: order.amount, expectedOrderId: orderId });
    order.status = result.paid ? 'paid' : `failed:${result.status}`;
    res.redirect(result.paid ? `/orders/${orderId}` : `/orders/${orderId}?payment=${encodeURIComponent(result.status)}`);
  } catch (error) {
    if (error instanceof NagadMismatchError) {
      order.status = 'review';
      console.error('Nagad record does not match the order', error.field, error.expected, error.actual);
    } else {
      console.error(error);
    }
    res.status(500).send('Could not confirm the payment; it will be checked again.');
  }
});

app.get('/orders/:id', (req, res) => res.json(orders.get(req.params.id) ?? null));

app.listen(3000, () => console.log('http://localhost:3000'));
