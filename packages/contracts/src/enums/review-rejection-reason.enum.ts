/** Why a reviewer refused a draft: one tap on the Approvals page. */
export const ReviewRejectionReason = {
  OFF_VOICE: 'off_voice',
  OTHER: 'other',
  WEAK_IDEA: 'weak_idea',
  WEAK_VISUAL: 'weak_visual',
  WRONG_FACTS: 'wrong_facts',
} as const;

export type ReviewRejectionReason =
  (typeof ReviewRejectionReason)[keyof typeof ReviewRejectionReason];

/** The one-tap answers to "Why?", in the order they are offered. */
export const REVIEW_REFUSAL_REASONS = [
  ReviewRejectionReason.OFF_VOICE,
  ReviewRejectionReason.WEAK_IDEA,
  ReviewRejectionReason.WRONG_FACTS,
  ReviewRejectionReason.WEAK_VISUAL,
] as const;
