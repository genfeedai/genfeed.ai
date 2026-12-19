import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';
import {
  getExecutionStepLabel,
  getStepIdLabel,
} from '@/features/workflows/utils/execution-steps';

/** Built-in work (agent turns, batches) has no workflow a person can open. */
export function isSystemRun(execution: ExecutionResult): boolean {
  return execution.metadata?.isSystemAction === true;
}

/**
 * The decision a run waits for. Only a running run can be decided: a cancelled
 * or failed one may still carry the question it stopped at.
 */
export function getPendingApproval(execution: ExecutionResult) {
  const pendingApproval = execution.metadata?.pendingApproval;
  return execution.status === WorkflowExecutionStatus.RUNNING &&
    pendingApproval?.nodeId
    ? pendingApproval
    : null;
}

export function getStepName(
  execution: ExecutionResult,
  nodeId: string,
): string | null {
  const step = (execution.nodeResults ?? []).find(
    (result) => result.nodeId === nodeId,
  );
  return step ? getExecutionStepLabel(step).title : getStepIdLabel(nodeId);
}

export function getFailedStepName(execution: ExecutionResult): string | null {
  return execution.failedNodeId
    ? getStepName(execution, execution.failedNodeId)
    : null;
}

export function getRunPath(executionId: string): string {
  return `${APP_ROUTES.AUTOMATION.RUNS}/${executionId}`;
}

export function downloadExecution(execution: ExecutionResult): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(execution, null, 2)], {
      type: 'application/json',
    }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `run-${execution.id}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
