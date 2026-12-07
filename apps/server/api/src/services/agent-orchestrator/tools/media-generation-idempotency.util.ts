import { createHash } from 'node:crypto';

const IDEMPOTENCY_KEY_MAX_LENGTH = 80;

/**
 * The `sourceActionId` a caller-supplied `idempotencyKey` maps to. The id
 * lookup that already de-duplicates a repeated submit is scoped to the
 * organization, so the key is hashed with it: two organizations can send the
 * same key, and a key can never collide with an id the Agent minted itself.
 * Returns `undefined` when no usable key was sent.
 */
export function idempotencySourceActionId(
  organizationId: string,
  idempotencyKey: unknown,
): string | undefined {
  if (typeof idempotencyKey !== 'string') return undefined;
  const key = idempotencyKey.trim();
  if (!key || key.length > IDEMPOTENCY_KEY_MAX_LENGTH) return undefined;
  const digest = createHash('sha256')
    .update(`${organizationId}\u0000${key}`)
    .digest('hex')
    .slice(0, 40);
  return `idem:${digest}`;
}
