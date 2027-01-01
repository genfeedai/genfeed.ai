import { logWorkflowExecutionCompletion } from '@api/collections/workflow-executions/services/workflow-execution-completion-log.util';
import { AgentFailureReason } from '@genfeedai/contracts';

function completionLogs(error?: string) {
  const logs: unknown[][] = [];
  logWorkflowExecutionCompletion(
    {
      log: (...entry) => logs.push(['log', ...entry]),
      warn: (...entry) => logs.push(['warn', ...entry]),
    },
    {
      durationMs: 1_500,
      error,
      estimatedDurationMs: 1_000,
      executionId: 'run-1',
      failureReason: error ? AgentFailureReason.UNKNOWN : undefined,
      workflowId: 'workflow-1',
    },
  );
  return logs;
}

describe('logWorkflowExecutionCompletion', () => {
  it('names the step and cause of a failed run without its credentials', () => {
    const [failure] = completionLogs(
      'Nodes failed: read-session: Action contract input validation failed. Bearer abcdef123456',
    );

    expect(failure).toMatchObject([
      'warn',
      'Workflow execution failed',
      {
        executionId: 'run-1',
        failedStep: 'read-session',
        workflowId: 'workflow-1',
      },
    ]);
    expect(JSON.stringify(failure)).toContain(
      'Action contract input validation failed',
    );
    expect(JSON.stringify(failure)).not.toContain('abcdef123456');
  });

  it('logs no failure for a completed run', () => {
    expect(completionLogs()).toEqual([
      [
        'log',
        'Workflow execution eta comparison',
        expect.objectContaining({ durationDeltaMs: 500 }),
      ],
    ]);
  });
});
