import { createHmac } from 'node:crypto';

/** The `Stripe-Signature` header the real signature check verifies. */
export function signStripePayload(
  payload: string,
  secret: string,
  timestamp: number,
): string {
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${payload}`)
    .digest('hex');
  return `t=${timestamp},v1=${signature}`;
}
