import { createHash } from 'node:crypto';
import {
  buildPostFollowUpApprovalPayload,
  PostFollowUpAction,
  PostFollowUpMissedTimePolicy,
} from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import type { PostFollowUp } from '@genfeedai/prisma';

type ApprovalFields = Pick<
  PostFollowUp,
  | 'action'
  | 'commentary'
  | 'delayMinutes'
  | 'destinationCredentialId'
  | 'missedTimePolicy'
  | 'missedTimeWindowMinutes'
  | 'scheduledAt'
  | 'sourcePostId'
>;

/** Digest of what a person reviews. A change to any of it is a new review. */
export function computePostFollowUpFingerprint(row: ApprovalFields): string {
  return createHash('sha256')
    .update(
      buildPostFollowUpApprovalPayload({
        action: row.action as PostFollowUpAction,
        commentary: row.commentary,
        delayMinutes: row.delayMinutes,
        destinationCredentialId: row.destinationCredentialId,
        missedTimePolicy: row.missedTimePolicy as PostFollowUpMissedTimePolicy,
        missedTimeWindowMinutes: row.missedTimeWindowMinutes,
        scheduledAt: row.scheduledAt,
        sourcePostId: row.sourcePostId,
      }),
    )
    .digest('hex');
}
