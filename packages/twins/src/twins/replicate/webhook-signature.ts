import { createHmac } from 'node:crypto';

const SECRET_PREFIX = 'whsec_';

/**
 * The three headers Replicate's SDK checks (`validateWebhook`): an HMAC-SHA256
 * over `id.timestamp.body`, keyed by the base64 part of the signing secret.
 */
export function signReplicateWebhook(
  body: string,
  secret: string,
  id: string,
  timestamp: number,
): Record<string, string> {
  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), 'base64');
  const signature = createHmac('sha256', key)
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64');
  return {
    'webhook-id': id,
    'webhook-signature': `v1,${signature}`,
    'webhook-timestamp': String(timestamp),
  };
}
