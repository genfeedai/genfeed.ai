import { AgentFailureReason } from '@genfeedai/contracts';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';

export function getExecutionTimestamp(execution: IWorkflowExecution): string {
  return execution.completedAt ?? execution.startedAt ?? execution.createdAt;
}

// Never interpolate raw execution errors or provider-supplied details here.
export function failureMessageKey(
  execution: Pick<IWorkflowExecution, 'failure' | 'failureReason'>,
) {
  switch (execution.failureReason ?? execution.failure?.reason) {
    case AgentFailureReason.DATA_SAVE_FAILED:
      return 'home.approvals.saveFailed';
    case AgentFailureReason.PROVIDER_AUTHENTICATION:
    case AgentFailureReason.PROVIDER_CONFIGURATION:
    case AgentFailureReason.PROVIDER_ACCESS_DENIED:
      return 'home.approvals.checkConnection';
    case AgentFailureReason.INSUFFICIENT_CREDITS:
      return 'home.approvals.checkCredits';
    case AgentFailureReason.MODEL_UNAVAILABLE:
      return 'home.approvals.modelUnavailable';
    case AgentFailureReason.CONNECTION_INTERRUPTED:
    case AgentFailureReason.PROVIDER_UNAVAILABLE:
    case AgentFailureReason.RATE_LIMITED:
    case AgentFailureReason.TIMEOUT:
      return 'home.approvals.providerBusy';
    default:
      return 'home.approvals.workflowFailed';
  }
}
