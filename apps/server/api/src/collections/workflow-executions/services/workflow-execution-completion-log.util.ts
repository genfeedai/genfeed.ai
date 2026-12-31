import { readOptionalNumber } from '@api/collections/workflow-executions/services/workflow-execution-runtime.util';
import type { AgentFailureReason } from '@genfeedai/contracts';
import { redactSensitiveString } from '@genfeedai/helpers/security/redact-sensitive-value.helper';

const MAX_LOGGED_ERROR_LENGTH = 500;

type CompletionLogger = {
  log(message: string, context?: unknown): void;
  warn(message: string, context?: unknown): void;
};

type WorkflowExecutionCompletionLog = {
  durationMs: number;
  error?: string;
  estimatedDurationMs: unknown;
  executionId: string;
  failureReason?: AgentFailureReason;
  workflowId: string;
};

/** The run page shows a plain reason only, so the cause has to be found here. */
export function logWorkflowExecutionCompletion(
  logger: CompletionLogger | undefined,
  completion: WorkflowExecutionCompletionLog,
): void {
  const { durationMs, error, executionId, workflowId } = completion;
  if (error) {
    logger?.warn('Workflow execution failed', {
      error: redactSensitiveString(error).slice(0, MAX_LOGGED_ERROR_LENGTH),
      executionId,
      failureReason: completion.failureReason,
      workflowId,
    });
  }

  const estimatedDurationMs = readOptionalNumber(
    completion.estimatedDurationMs,
  );
  if (estimatedDurationMs === undefined) return;
  logger?.log('Workflow execution eta comparison', {
    durationDeltaMs: durationMs - estimatedDurationMs,
    estimatedDurationMs,
    executionId,
    observedDurationMs: durationMs,
    workflowId,
  });
}
