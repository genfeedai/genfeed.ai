import {
  normalizeReviewDecision,
  ReviewDecision,
  TargetExecutionState,
} from '@genfeedai/contracts';

export interface PostReviewLineageFields {
  reviewTurboRunId?: string | null;
  reviewItemId?: string | null;
}

export interface PostAwaitingReviewFields extends PostReviewLineageFields {
  reviewDecision?: unknown;
}

/**
 * A post only has review lineage when it actually came from a review batch
 * or item. A post created outside review flow never has either field set.
 */
export function hasPostReviewLineage(post: PostReviewLineageFields): boolean {
  return Boolean(post.reviewTurboRunId) || Boolean(post.reviewItemId);
}

/**
 * A post is genuinely awaiting review only when it has review lineage and no
 * decision has been recorded yet. An ordinary draft that was never submitted
 * for review, and a rejected draft that already has a decision, both fail
 * this — treating either as "awaiting review" pointed the reviewer at the
 * wrong queue and mislabeled content nobody is waiting on (#5483 fix,
 * Codex P2 finding).
 */
export function isPostAwaitingReview(post: PostAwaitingReviewFields): boolean {
  return (
    hasPostReviewLineage(post) &&
    normalizeReviewDecision(post.reviewDecision) === ReviewDecision.UNSET
  );
}

/**
 * Only someone who may approve posts can publish or schedule this one: it went
 * to review and is not approved, also when changes were asked for or it was
 * refused.
 */
export function needsPostApprover(post: PostAwaitingReviewFields): boolean {
  return (
    hasPostReviewLineage(post) &&
    normalizeReviewDecision(post.reviewDecision) !== ReviewDecision.APPROVED
  );
}

export interface PostHoldFields {
  policyViolations?: unknown;
  publishApprovalId?: string | null;
  targetExecutionState?: string | null;
}

/** Where an approved post goes. Out of these states its hold counts again. */
const APPROVED_STATES = new Set<string | null | undefined>([
  TargetExecutionState.SCHEDULED,
  TargetExecutionState.PUBLISHING,
  TargetExecutionState.PUBLISHED,
  TargetExecutionState.FAILED,
  TargetExecutionState.SKIPPED,
]);

/**
 * A publishing rule stopped this post until a person approves it. The rules it
 * broke stay on the post afterwards, so they count until it is approved and on
 * its way, and again once it is paused, cancelled or a draft. A tone note is
 * advice and never holds a post.
 */
export function isPostHeld(post: PostHoldFields): boolean {
  const broken: unknown[] = Array.isArray(post.policyViolations)
    ? post.policyViolations
    : [];
  return (
    broken.some(
      (violation) =>
        typeof violation === 'object' &&
        violation !== null &&
        'rule' in violation &&
        violation.rule !== 'guardrail',
    ) &&
    !(post.publishApprovalId && APPROVED_STATES.has(post.targetExecutionState))
  );
}

/** Publishing or scheduling this post would approve it, so it takes an approver. */
export function takesPostApprover(
  post: PostAwaitingReviewFields & PostHoldFields,
): boolean {
  return needsPostApprover(post) || isPostHeld(post);
}
