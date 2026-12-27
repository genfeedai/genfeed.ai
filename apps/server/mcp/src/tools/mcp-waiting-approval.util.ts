import { McpApprovalStatus } from '@genfeedai/contracts';
import { isRecord } from '@genfeedai/utils/data/extract.util';

/**
 * Whether a result says that nothing ran because a person has yet to approve
 * it. `/mcp/chatgpt` sends such a result without the error mark, so whatever
 * tells done from not done asks this as well as `isError`.
 */
export function isWaitingForApproval(result: unknown): boolean {
  if (!isRecord(result) || !isRecord(result.structuredContent)) return false;
  const { approvalId, approvalStatus, code } = result.structuredContent;
  return (
    code === 'approval_pending' &&
    Boolean(approvalId) &&
    approvalStatus === McpApprovalStatus.PENDING
  );
}
