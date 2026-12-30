import type {
  McpApprovalDecision,
  McpCard,
  McpCardAction,
} from '@mcp/shared/interfaces/mcp-app.interface';
import { WORKFLOW_REVIEW_PREFIX } from '@mcp/ui/card-approval-proof';
import { scheduleApproveLabel } from '@mcp/ui/card-fields';

/** Marks an answer Genfeed refused, as opposed to one the host never confirmed. */
export const APPROVAL_REFUSED = 'ApprovalRefused';

/**
 * What the card says when an answer did not go through. Only a refusal from
 * Genfeed proves nothing ran; a cancelled, failed or unanswered host call
 * could have reached Genfeed, so the card sends the person to check.
 */
export function approvalFailureNotice(
  error: unknown,
  action: Extract<McpCardAction, { kind: 'resolve_approval' }>,
  isScheduleReview: boolean,
): string {
  if (!(error instanceof Error) || error.name !== APPROVAL_REFUSED)
    return 'This client did not confirm the answer, so Genfeed may not have it. Check the review in Genfeed before answering again.';
  if (error.message === 'approval_card_expired')
    return 'This card expired, so nothing was run. Ask to see it again, or review it in Genfeed.';
  if (action.approvalId.startsWith(WORKFLOW_REVIEW_PREFIX))
    return error.message === 'approval_stale'
      ? 'This workflow review changed or was already answered. Check the run again.'
      : 'The answer was not confirmed. Check the workflow run, organization and your permissions before trying again.';
  if (error.message === 'approval_stale')
    return 'These posts changed after this card was shown, so nothing was scheduled. Ask to review them again.';
  if (error.message === 'scheduling_failed')
    return 'Genfeed could not schedule any of these posts, so nothing was scheduled. Ask why to see the reason for each post.';
  if (
    error.message === 'publishing_held' ||
    error.message === 'policy_check_unavailable'
  )
    return 'Genfeed created these posts, but some are held for review. Open Genfeed to review them; do not schedule them again.';
  if (action.decision !== 'approve')
    return 'This client could not answer the review. Review it in Genfeed instead.';
  return isScheduleReview
    ? 'Genfeed did not schedule these posts. Nothing was scheduled; they are still waiting for review in Genfeed.'
    : 'Genfeed did not approve the action. Only the member who asked for it, as an owner or admin, can approve it here. It is still waiting in Genfeed.';
}

/**
 * A review card's Approve counts only the posts still in the batch, so the
 * person sees how many they schedule after leaving some out.
 */
export function withLeftOutCount(
  item: McpCard,
  leftOut: readonly number[] | undefined,
): McpCard {
  if (!leftOut?.length || !item.actions) return item;
  return {
    ...item,
    actions: item.actions.map((action) =>
      action.kind === 'resolve_approval' &&
      action.decision === 'approve' &&
      action.postCount !== undefined
        ? {
            ...action,
            label: scheduleApproveLabel(action.postCount - leftOut.length),
          }
        : action,
    ),
  };
}
/** What the card tells the model after the person answers a scheduling review. */
export function reviewOutcomeMessage(decision: McpApprovalDecision): string {
  if (decision === 'approve')
    return 'I approved the scheduling review card, and it scheduled the posts I kept. Do not schedule them again.';
  if (decision === 'request_changes')
    return 'I requested changes on the scheduling review card. Nothing was scheduled. Ask me what to change, revise the posts, then show a new review.';
  return 'I rejected the scheduling review card. Nothing was scheduled. Do not schedule these posts.';
}
