import { createHash, createHmac } from 'node:crypto';

const TOKEN_CONTEXT = 'event-order-link-v1';
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/**
 * The private link token of an order. It is derived from the order id and a
 * server secret, so a lost link can be emailed again without storing the
 * token: the database holds only its hash, and a leaked table opens nothing.
 */
export function deriveEventOrderToken(orderId: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`${TOKEN_CONTEXT}:${orderId}`)
    .digest('base64url');
}

/** What the database stores in place of the token. */
export function hashEventOrderToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Tokens are 43 base64url characters; anything else cannot match a row. */
export function isEventOrderTokenShape(token: string): boolean {
  return TOKEN_SHAPE.test(token);
}
