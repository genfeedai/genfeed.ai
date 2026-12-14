/** The result `_meta` key that carries the approval proof to the card view (#9754). */
export const CARD_APPROVAL_PROOF_META_KEY = 'genfeed/cardApprovalProof';

/**
 * The result `_meta` key that carries the digest of the posts a scheduling
 * review showed (#13003), so an answer given in an approval prompt instead of
 * the card is bound to the same posts.
 */
export const SCHEDULE_REVIEW_DIGEST_META_KEY = 'genfeed/scheduleReviewDigest';

/** The `resolve_approval` argument the card sends the proof back in. */
export const CARD_APPROVAL_PROOF_ARGUMENT = 'cardProof';

/**
 * The result `_meta` key that carries the card's direct-answer ticket (#13248):
 * where to POST the answer and the capability that authorizes it.
 */
export const CARD_DIRECT_ANSWER_META_KEY = 'genfeed/cardDirectAnswer';
