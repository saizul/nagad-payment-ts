// Server-only Nagad client for a Next.js App Router project.
import 'server-only';
import { NagadClient } from 'nagad-payment-ts';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export const nagad = new NagadClient({
  environment: process.env.NAGAD_ENV === 'live' ? 'live' : 'sandbox',
  merchantId: env('NAGAD_MERCHANT_ID'),
  merchantNumber: process.env.NAGAD_MERCHANT_NUMBER,
  merchantPrivateKey: env('NAGAD_MERCHANT_PRIVATE_KEY'),
  nagadPublicKey: env('NAGAD_PUBLIC_KEY'),
  callbackUrl: env('NAGAD_CALLBACK_URL'), // e.g. https://shop.example.com/api/nagad/callback
  clientIp: env('NAGAD_CLIENT_IP'),
});
