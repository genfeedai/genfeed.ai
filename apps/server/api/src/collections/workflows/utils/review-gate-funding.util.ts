import { WorkflowFundingAdmissionClosedException } from '@api/exceptions/business-logic.exception';

/** Shown to the reviewer; the gate stays open so the run can be rejected. */
const FUNDING_CLOSED_MESSAGE =
  'The credits held for this run are no longer available, so it cannot continue. Reject this review and start the workflow again.';
const FUNDING_CLOSED_TIMEOUT_REASON =
  'Review timed out and the credits held for this run are no longer available';
const REVIEW_TIMEOUT_REASON = 'Review timed out with no reviewer response';

export type RenewWorkflowFunding = (
  executionId: string,
  organizationId: string,
) => Promise<void>;

/** The review may have outlasted the time the run had to start paid steps. */
export async function renewFundingForApproval(
  renewFunding: RenewWorkflowFunding | undefined,
  executionId: string,
  organizationId: string,
): Promise<void> {
  try {
    await renewFunding?.(executionId, organizationId);
  } catch (error: unknown) {
    if (error instanceof WorkflowFundingAdmissionClosedException)
      throw new WorkflowFundingAdmissionClosedException(FUNDING_CLOSED_MESSAGE);
    throw error;
  }
}

/** Resolves an unanswered review the way its node asks for. */
export async function resolveUnansweredReview<T>(
  isAutoApproved: boolean,
  resolve: (approved: boolean, rejectionReason?: string) => Promise<T>,
): Promise<T> {
  if (!isAutoApproved) return resolve(false, REVIEW_TIMEOUT_REASON);
  try {
    return await resolve(true);
  } catch (error: unknown) {
    // Nobody is there to reject it, and the next sweep cannot do better.
    if (error instanceof WorkflowFundingAdmissionClosedException)
      return resolve(false, FUNDING_CLOSED_TIMEOUT_REASON);
    throw error;
  }
}
