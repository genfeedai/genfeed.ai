import { logWorkflowExecutionEtaComparison } from '@api/collections/workflow-executions/services/workflow-execution-eta-log.util';
import {
  readFailedWorkflowStep,
  toWorkflowFailureReason,
} from '@api/collections/workflows/utils/workflow-failure-reason.util';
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
    // A step named `read-session` in front of the cause looks like a secret to
    // the redactor, which would then hide the cause.
    logger?.warn('Workflow execution failed', {
      error: redactSensitiveString(toWorkflowFailureReason(error)).slice(
        0,
        MAX_LOGGED_ERROR_LENGTH,
      ),
      executionId,
      failedStep: readFailedWorkflowStep(error),
      failureReason: completion.failureReason,
      workflowId,
    });
  }

  logWorkflowExecutionEtaComparison(
    logger,
    executionId,
    workflowId,
    durationMs,
    completion.estimatedDurationMs,
  );
}
