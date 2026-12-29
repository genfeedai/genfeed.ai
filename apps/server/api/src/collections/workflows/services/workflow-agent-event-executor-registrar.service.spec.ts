import { WorkflowAgentEventExecutorRegistrarService } from '@api/collections/workflows/services/workflow-agent-event-executor-registrar.service';
import type { AgentEventRunService } from '@api/services/agent-event-run/agent-event-run.service';
import type {
  AgentEventRunOutcome,
  AgentEventRunRequest,
} from '@api/services/agent-event-run/agent-event-run.types';
import type { WorkflowEngine } from '@genfeedai/workflows/engine';
import { describe, expect, it } from 'vitest';

/** Runs the registered step once and says what it asked for and answered. */
async function runStep(outcome: AgentEventRunOutcome) {
  const requests: AgentEventRunRequest[] = [];
  type Step = (
    node: unknown,
    inputs: Map<string, unknown>,
    context: unknown,
  ) => Promise<{ message: string; reason: string | null }>;
  const steps: Step[] = [];
  new WorkflowAgentEventExecutorRegistrarService({
    runForEvent: async (request: AgentEventRunRequest) => {
      requests.push(request);
      return outcome;
    },
  } as unknown as AgentEventRunService).register({
    registerExecutor: (_actionId: string, step: Step) => steps.push(step),
  } as unknown as WorkflowEngine);
  const output = await steps[0]?.(
    {
      config: { instruction: 'Draft a reply', strategyId: 'strategy-1' },
      id: 'agent-run',
    },
    new Map([['eventText', 'hello']]),
    {
      executionId: 'execution-1',
      organizationId: 'org-1',
      userId: 'user-1',
      workflowId: 'workflow-1',
    },
  );
  return { output, request: requests[0] };
}

describe('the step that runs a content agent from an event', () => {
  it('tells run history apart: used up, waiting, and waited too long (#14337)', async () => {
    const messageFor = async (
      reason: 'budget_reached' | 'wait_expired' | 'waiting_for_credits',
    ) => (await runStep({ reason, started: false })).output?.message;

    expect(await messageFor('budget_reached')).toBe(
      'The agent or its brand used up a daily, weekly or monthly credit limit, so no run started.',
    );
    expect(await messageFor('waiting_for_credits')).toMatch(
      /^Waiting for credits: .* held by runs in progress .* within 24 hours/,
    );
    expect(await messageFor('wait_expired')).toMatch(/waited 24 hours/);
  });

  it('names its own step, whose stored result says whether the event waits', async () => {
    const { request } = await runStep({
      agentExecutionId: 'exec-1',
      started: true,
      threadId: 'thread-1',
    });

    expect(request).toMatchObject({
      workflowExecutionId: 'execution-1',
      workflowNodeId: 'agent-run',
    });
  });
});
