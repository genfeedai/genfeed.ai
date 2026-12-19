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

export function getFailedStepName(execution: ExecutionResult): string | null {
  const { failedNodeId } = execution;
  if (!failedNodeId) {
    return null;
  }
  const failedStep = execution.nodeResults.find(
    (step) => step.nodeId === failedNodeId,
  );
  return failedStep
    ? getExecutionStepLabel(failedStep).title
    : getStepIdLabel(failedNodeId);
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
