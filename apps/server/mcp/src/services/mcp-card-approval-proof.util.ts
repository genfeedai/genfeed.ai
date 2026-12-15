import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The Approve button on the MCP App approval card (#9754). The card's click and
 * a model's `resolve_approval` call reach the server as the same request, so a
 * click is told apart by a proof only the card view holds. The server returns
 * the proof in the pending result's `_meta`, which a host hands to the view and
 * keeps out of the model's context. It names one approval and one member, and
 * it expires, so a copied proof approves nothing else and nothing later.
 * A scheduling review card (#13003) also signs a digest of the posts it showed,
 * so an approve is checked against what the person actually read.
 */

const CARD_APPROVAL_PROOF_TTL_MS = 10 * 60 * 1000;
const REVIEW_DIGEST_PATTERN = /^[A-Za-z0-9_-]*$/;

export interface CardApprovalProofs {
  /** A proof the card can send back to answer this one approval. */
  mint(approvalId: string, reviewDigest?: string): string;
  /**
   * What the proof signed, when it was minted for this approval, for this
   * member, and is still fresh; `'expired'` when it was but its time ran out,
   * so the card can say so; null otherwise. `reviewDigest` is empty when the
   * card showed no posts.
   */
  verify(
    approvalId: string,
    proof: unknown,
  ): { reviewDigest: string } | 'expired' | null;
}

/**
 * Proofs keyed from the service key the MCP server already shares with the
 * API, bound to the calling member. Null without a service key or a member:
 * the card then offers only Decline and the review-inbox link.
 */
export function createCardApprovalProofs(
  serviceKey: unknown,
  member: { token?: string; userId?: string },
  now: () => number = Date.now,
): CardApprovalProofs | null {
  const memberId = member.userId || member.token;
  if (typeof serviceKey !== 'string' || !serviceKey || !memberId) return null;
  const key = createHash('sha256')
    .update(`genfeed.mcp.card-approval:${serviceKey}`)
    .digest();
  const sign = (approvalId: string, reviewDigest: string, expiresAt: number) =>
    createHmac('sha256', key)
      .update(`${memberId}\0${approvalId}\0${reviewDigest}\0${expiresAt}`)
      .digest('base64url');
  return {
    mint(approvalId, reviewDigest = '') {
      if (!REVIEW_DIGEST_PATTERN.test(reviewDigest)) {
        throw new Error('A review digest is base64url text.');
      }
      const expiresAt = now() + CARD_APPROVAL_PROOF_TTL_MS;
      return `${expiresAt}.${reviewDigest}.${sign(approvalId, reviewDigest, expiresAt)}`;
    },
    verify(approvalId, proof) {
      if (typeof proof !== 'string') return null;
      const [expiry, reviewDigest, signature, ...rest] = proof.split('.');
      const expiresAt = Number(expiry);
      if (
        rest.length > 0 ||
        reviewDigest === undefined ||
        !signature ||
        !Number.isSafeInteger(expiresAt)
      ) {
        return null;
      }
      const expected = Buffer.from(sign(approvalId, reviewDigest, expiresAt));
      const given = Buffer.from(signature);
      if (
        given.length !== expected.length ||
        !timingSafeEqual(given, expected)
      ) {
        return null;
      }
      // Only a genuine proof is told apart as expired.
      return expiresAt < now() ? 'expired' : { reviewDigest };
    },
  };
}
