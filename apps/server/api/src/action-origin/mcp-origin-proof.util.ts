import { createHash, timingSafeEqual } from 'node:crypto';

/** What the MCP adapter hashes with the service key to prove a confirmation. */
const MCP_CONFIRMATION_PROOF_SALT = ':confirmed-in-conversation';

function matchesProof(
  configuredServiceKey: unknown,
  salt: string,
  supplied: unknown,
): boolean {
  if (
    typeof configuredServiceKey !== 'string' ||
    configuredServiceKey.length === 0 ||
    typeof supplied !== 'string'
  ) {
    return false;
  }
  const expected = Buffer.from(
    createHash('sha256')
      .update(`${configuredServiceKey}${salt}`)
      .digest('base64url'),
  );
  // Byte lengths, not string lengths: a non-ASCII header of the same string
  // length would otherwise make timingSafeEqual throw instead of failing.
  const proof = Buffer.from(supplied);
  return expected.length === proof.length && timingSafeEqual(expected, proof);
}

/**
 * The approval id a YouTube proof names, when the proof is the one the MCP
 * adapter makes for that approval (`<approvalId>.<digest>`); null otherwise.
 * Only the MCP server holds the service key, so a match means a member
 * answered Approve on that approval. Fails closed without a service key.
 */
export function readTrustedYoutubeApprovalProof(
  configuredServiceKey: unknown,
  supplied: unknown,
): string | null {
  if (typeof supplied !== 'string') return null;
  const separator = supplied.lastIndexOf('.');
  if (separator <= 0) return null;
  const approvalId = supplied.slice(0, separator);
  return matchesProof(
    configuredServiceKey,
    `:youtube-approved:${approvalId}`,
    supplied.slice(separator + 1),
  )
    ? approvalId
    : null;
}

/**
 * Whether `supplied` is the proof the MCP adapter sends on every API call: the
 * SHA-256 of the service key both servers share (`GENFEEDAI_API_KEY`). Only the
 * MCP server holds that key, so a match means the request came through it.
 * Fails closed when no service key is configured.
 */
export function isTrustedMcpOriginProof(
  configuredServiceKey: unknown,
  supplied: unknown,
): boolean {
  return matchesProof(configuredServiceKey, '', supplied);
}

/**
 * Whether `supplied` is the proof the MCP adapter adds only to a call the
 * person confirmed in the conversation. Same shared key, different digest, so
 * the origin proof cannot stand in for it.
 */
export function isTrustedMcpConfirmationProof(
  configuredServiceKey: unknown,
  supplied: unknown,
): boolean {
  return matchesProof(
    configuredServiceKey,
    MCP_CONFIRMATION_PROOF_SALT,
    supplied,
  );
}

/**
 * Whether `supplied` is the proof the MCP adapter adds only to the answer a
 * person gave to this workflow review, with this decision. Fails closed without
 * a service key, and when the request does not name a run, step and decision.
 */
export function isTrustedMcpWorkflowReviewProof(
  configuredServiceKey: unknown,
  review: { executionId: unknown; nodeId: unknown; isApproved: unknown },
  supplied: unknown,
): boolean {
  const { executionId, nodeId, isApproved } = review;
  if (
    typeof executionId !== 'string' ||
    typeof nodeId !== 'string' ||
    typeof isApproved !== 'boolean'
  ) {
    return false;
  }
  return matchesProof(
    configuredServiceKey,
    `:workflow-review:${JSON.stringify([executionId, nodeId, isApproved])}`,
    supplied,
  );
}
