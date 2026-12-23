import type { WorkflowExecutionProgressService } from '@api/collections/workflows/services/workflow-execution-progress.service';
import type {
  WorkflowNodeClaimLease,
  WorkflowNodeClaimService,
} from '@api/collections/workflows/services/workflow-node-claim.service';
import { AGENT_EVENT_RUN_ACTION_ID } from '@api/services/agent-event-run/agent-event-run.constants';
import { isWaitingAgentEventOutput } from '@api/services/agent-event-run/agent-event-run.util';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import {
  type ExecutableNode,
  getExecutableNodeOperationId,
  type NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';

type WaitingNodeState = {
  executionId: string;
  nodeResults: Map<string, NodeExecutionResult>;
  suspendedNodes: Set<string>;
};

/** Whether the step stopped to wait for an agent's credits (#14337). */
export function isWaitingNodeResult(
  node: ExecutableNode,
  result: NodeExecutionResult,
): boolean {
  return (
    result.status === 'completed' &&
    getExecutableNodeOperationId(node) === AGENT_EVENT_RUN_ACTION_ID &&
    isWaitingAgentEventOutput(result.output)
  );
}

/**
 * Leaves the step open: the run history shows it running, with the reason it
 * waits as its output. Its claim is given back last, so the pass that wakes it
 * finds that reason stored.
 */
export const suspendWaitingNode = traced(
  'suspendWaitingNode',
  async (
    state: WaitingNodeState,
    node: ExecutableNode,
    result: NodeExecutionResult,
    services: {
      lease?: WorkflowNodeClaimLease;
      nodeClaims?: Pick<WorkflowNodeClaimService, 'release'>;
      progress: Pick<WorkflowExecutionProgressService, 'trackNodeResult'>;
    },
  ): Promise<void> => {
    await services.progress.trackNodeResult(
      state.executionId,
      node.id,
      getExecutableNodeOperationId(node),
      {
        output: result.output as Record<string, unknown>,
        startedAt: result.startedAt,
        status: WorkflowExecutionStatus.RUNNING,
      },
      { currentPhase: 'Waiting for agent credits' },
    );
    if (services.lease) {
      await services.nodeClaims?.release(services.lease);
    }
    state.nodeResults.set(node.id, {
      ...result,
      completedAt: undefined,
      creditsUsed: 0,
      status: 'running',
    });
    state.suspendedNodes.add(node.id);
  },
);
