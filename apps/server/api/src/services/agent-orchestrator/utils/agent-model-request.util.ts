import type { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import type { AgentChatContext } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

export const MODEL_CANCEL_CHECK_INTERVAL_MS = 750;

export class AgentRunCancelledError extends Error {
  constructor() {
    super('Agent run cancelled');
    this.name = 'AgentRunCancelledError';
  }
}

export const isAgentRunCancelled = traced(
  'isAgentRunCancelled',
  async (
    executions: WorkflowExecutionsService,
    context: AgentChatContext,
  ): Promise<boolean> => {
    if (!context.executionId) return false;
    const execution = await executions.findOneSelect(
      scopedWhere(context.organizationId, { id: context.executionId }),
      { status: true },
    );
    return execution?.status === WorkflowExecutionStatus.CANCELLED;
  },
);

// Stop may run on another host. Read the durable status before dispatch and
// while waiting, including before the first byte and between stream events.
export const runAgentModelRequest = traced(
  'runAgentModelRequest',
  async <T>(
    executions: WorkflowExecutionsService,
    context: AgentChatContext,
    request: (signal?: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    if (!context.executionId) return request();
    if (await isAgentRunCancelled(executions, context))
      throw new AgentRunCancelledError();

    const controller = new AbortController();
    let finished = false;
    const poll = async (): Promise<void> => {
      try {
        if (await isAgentRunCancelled(executions, context)) {
          if (!finished) controller.abort(new AgentRunCancelledError());
          return;
        }
      } catch {
        // Retry transient lookup failures without abandoning a live request.
      }
      if (!finished) timer = setTimeout(poll, MODEL_CANCEL_CHECK_INTERVAL_MS);
    };
    let timer = setTimeout(poll, MODEL_CANCEL_CHECK_INTERVAL_MS);
    try {
      return await request(controller.signal);
    } catch (error) {
      // Each transport reports abort differently. Only our own signal means Stop.
      controller.signal.throwIfAborted();
      throw error;
    } finally {
      finished = true;
      clearTimeout(timer);
    }
  },
);
