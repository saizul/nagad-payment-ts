// POST /api/nagad/checkout  { "cartId": "..." }  ->  { "redirectUrl": "..." }
import { NextResponse } from 'next/server';
import { isNagadError } from 'nagad-payment-ts';
import { nagad } from '../../../../lib/nagad';

export const runtime = 'nodejs'; // node:crypto is required; the Edge runtime will not work.

export async function POST(request: Request) {
  const { cartId } = (await request.json()) as { cartId?: string };
  if (!cartId) return NextResponse.json({ error: 'cartId is required' }, { status: 400 });

  // Look the price up on the server; never take the amount from the browser.
  const amount = await priceForCart(cartId);
  const orderId = `ORD${Date.now()}`;
  await saveOrder(orderId, cartId, amount);

  try {
    const { redirectUrl } = await nagad.createPayment({ orderId, amount });
    return NextResponse.json({ redirectUrl });
  } catch (error) {
    const code = isNagadError(error) ? error.code : 'NAGAD_UNAVAILABLE';
    return NextResponse.json({ error: code }, { status: 502 });
  }
}

// Replace these with your database.
async function priceForCart(_cartId: string): Promise<string> {
  return '250.00';
}
async function saveOrder(_orderId: string, _cartId: string, _amount: string): Promise<void> {}
