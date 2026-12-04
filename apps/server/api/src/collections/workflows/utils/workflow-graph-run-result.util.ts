import type {
  ExecutionRunResult,
  NodeExecutionResult,
} from '@genfeedai/workflows/engine';

export type GraphRunResultState = {
  executionError?: string;
  executionId: string;
  executionStatus: 'completed' | 'failed';
  nodeResults: Map<string, NodeExecutionResult>;
  startedAt: Date;
  totalCreditsUsed: number;
  workflow: { id: string };
};

export function buildRunningGraphResult(
  state: GraphRunResultState,
): ExecutionRunResult {
  return {
    nodeResults: state.nodeResults,
    runId: state.executionId,
    startedAt: state.startedAt,
    status: 'running',
    totalCreditsUsed: state.totalCreditsUsed,
    workflowId: state.workflow.id,
  };
}

export function finalizeGraphRunResult(
  state: GraphRunResultState,
): ExecutionRunResult {
  const failedNodes = [...state.nodeResults.entries()].filter(
    ([, result]) => result.status === 'failed',
  );
  if (failedNodes.length > 0 || state.executionStatus === 'failed') {
    state.executionStatus = 'failed';
    state.executionError ??= `Nodes failed: ${failedNodes
      .map(([id, result]) => (result.error ? `${id}: ${result.error}` : id))
      .join(', ')}`;
  }
  return {
    completedAt: new Date(),
    error: state.executionError,
    nodeResults: state.nodeResults,
    runId: state.executionId,
    startedAt: state.startedAt,
    status: state.executionStatus,
    totalCreditsUsed: state.totalCreditsUsed,
    workflowId: state.workflow.id,
  };
}
