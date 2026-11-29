// GET /api/nagad/callback?payment_ref_id=...&order_id=...&status=...
import { NextResponse, type NextRequest } from 'next/server';
import { NagadMismatchError } from 'nagad-payment-ts';
import { nagad } from '../../../../lib/nagad';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const orderId = request.nextUrl.searchParams.get('order_id') ?? '';
  const order = await findOrder(orderId);
  if (!order) return NextResponse.redirect(new URL('/checkout?error=unknown_order', request.url));
  if (order.status === 'paid') return NextResponse.redirect(new URL(`/orders/${orderId}`, request.url));

  try {
    const result = await nagad.confirmPayment(request.nextUrl.searchParams, {
      expectedAmount: order.amount,
      expectedOrderId: orderId,
    });
    await markOrder(orderId, result.paid ? 'paid' : 'failed', result.payment.issuerPaymentRefNo);
    const target = result.paid ? `/orders/${orderId}` : `/checkout?payment=${encodeURIComponent(result.status)}`;
    return NextResponse.redirect(new URL(target, request.url));
  } catch (error) {
    if (error instanceof NagadMismatchError) await markOrder(orderId, 'review', null);
    return NextResponse.redirect(new URL(`/orders/${orderId}?payment=pending`, request.url));
  }
}

// Replace these with your database.
async function findOrder(_orderId: string): Promise<{ amount: string; status: string } | null> {
  return { amount: '250.00', status: 'pending' };
}
async function markOrder(_orderId: string, _status: string, _issuerRef: string | null): Promise<void> {}
