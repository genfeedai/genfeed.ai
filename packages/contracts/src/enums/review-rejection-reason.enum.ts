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
