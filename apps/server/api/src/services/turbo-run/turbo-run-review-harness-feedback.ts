import type { HarnessReviewFeedbackService } from '@api/services/harness/harness-review-feedback.service';
import type { TurboRunItemFull } from '@api/services/turbo-run/turbo-run.types';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import {
  ReviewDecision,
  ReviewRejectionReason,
  TurboRunItemStatus,
} from '@genfeedai/contracts';

/** How each refusal reason reads in the brand's feedback trail. */
const REJECTION_REASON_TEXT: Readonly<
  Partial<Record<ReviewRejectionReason, string>>
> = {
  [ReviewRejectionReason.OFF_VOICE]: 'Does not sound like the brand',
  [ReviewRejectionReason.WEAK_IDEA]: 'The idea is weak',
  [ReviewRejectionReason.WEAK_VISUAL]: 'The visual is weak',
  [ReviewRejectionReason.WRONG_FACTS]: 'Facts are wrong',
};

/** The picked reason, then the reviewer's own words when there are any. */
function describeRejection(
  rejectionReason: ReviewRejectionReason | undefined,
  note: string | undefined,
): string | undefined {
  const picked = rejectionReason && REJECTION_REASON_TEXT[rejectionReason];
  return [picked, note?.trim()].filter(Boolean).join(': ') || undefined;
}

/**
 * Feeds human review decisions on generated Turbo run items back into the
 * brand's harness profile: anti-examples for rejections and change requests,
 * positive examples for approvals. Fire-and-forget: the harness service never
 * throws, but this is still not awaited so a slow or failed feedback write
 * can never delay or fail the review action itself.
 */
export function recordTurboReviewFeedback(
  feedbackService: HarnessReviewFeedbackService | undefined,
  items: TurboRunItemFull[],
  decision: ReviewDecision,
  organizationId: string,
  brandId: string | undefined,
  options: {
    reason?: string;
    rejectionReason?: ReviewRejectionReason;
    userId?: string;
  } = {},
): void {
  if (!feedbackService) {
    return;
  }

  for (const item of items) {
    // The post editor stores markup; the brand learns the words.
    const content = htmlToText(item.caption ?? item.prompt);
    if (!content) {
      continue;
    }
    void feedbackService.recordReviewDecision({
      brandId,
      content,
      decision,
      organizationId,
      reason: describeRejection(options.rejectionReason, options.reason),
      rejectionReason: options.rejectionReason,
      sourceId: item.id,
      sourceType: 'turbo_run_item',
      userId: options.userId,
    });
  }
}

/** A rewrite is logged as a `Content rewritten` change request on the item. */
function hasBeenRewritten(item: TurboRunItemFull): boolean {
  return (item.reviewEvents ?? []).some(
    (event) => event.decision === ReviewDecision.REQUEST_CHANGES,
  );
}

/** The finished drafts this approval takes as they are, not approved before. */
export function findUneditedApprovals(
  items: readonly TurboRunItemFull[],
  approvedIds: ReadonlySet<string>,
): TurboRunItemFull[] {
  return items.filter(
    (item) =>
      approvedIds.has(item.id) &&
      item.status === TurboRunItemStatus.COMPLETED &&
      item.reviewDecision !== ReviewDecision.APPROVED &&
      !hasBeenRewritten(item),
  );
}
