import type { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import type {
  DelayResumeJobData,
  TriggerEvent,
} from '@api/collections/workflows/services/workflow-executor.types';
import {
  type DelayPause,
  readDelayPause,
} from '@api/collections/workflows/utils/workflow-delay-pause.util';
import {
  buildRunningGraphResult,
  type GraphRunResultState,
} from '@api/collections/workflows/utils/workflow-graph-run-result.util';
import type {
  ExecutableWorkflow,
  ExecutionRunResult,
} from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';

type ParkedRunState = GraphRunResultState & {
  completedNodes: Set<string>;
  executionOrder: string[];
  nodeCache: Map<string, unknown>;
  options: { nodeOutputCache?: Record<string, unknown> };
  skippedNodes: Set<string>;
  triggerEvent: TriggerEvent;
  workflow: ExecutableWorkflow;
};

export type PendingDelay = { data: DelayResumeJobData; pause: DelayPause };

type ExecutionReader = Pick<WorkflowExecutionsService, 'findOne'>;

/**
 * Re-entering a run that is still parked on a delay or a review gate (queue
 * redelivery, provider callback) must leave it parked: hydration reads a
 * paused delay as completed, and pausing a gate again would notify its
 * reviewers a second time.
 */
export const findParkedRunResult = traced(
  'findParkedRunResult',
  async (
    state: ParkedRunState,
    executions: ExecutionReader | undefined,
  ): Promise<{
    pendingDelay?: PendingDelay;
    result: ExecutionRunResult;
  } | null> => {
    for (const node of state.workflow.nodes) {
      if (node.type === 'delay') {
        const pendingDelay = findPendingDelay(state, node.id);
        if (pendingDelay) {
          return { pendingDelay, result: buildRunningGraphResult(state) };
        }
      }
      if (
        node.type === 'reviewGate' &&
        !state.nodeResults.has(node.id) &&
        !state.skippedNodes.has(node.id) &&
        (await isAwaitingApproval(state, node.id, executions))
      ) {
        return { result: buildRunningGraphResult(state) };
      }
    }
    return null;
  },
);

function findPendingDelay(
  state: ParkedRunState,
  nodeId: string,
): PendingDelay | null {
  // The resume job passes the delay's own output back in; that run is the one
  // meant to go past it.
  if (state.options.nodeOutputCache?.[nodeId] !== undefined) return null;
  const pause = readDelayPause(state.nodeResults.get(nodeId)?.output);
  if (!pause || pause.resumeAt.getTime() <= Date.now()) return null;
  return { data: buildDelayResumeJobData(state, nodeId), pause };
}

export function buildDelayResumeJobData(
  state: Omit<ParkedRunState, 'executionStatus' | 'options'>,
  delayNodeId: string,
): DelayResumeJobData {
  return {
    delayNodeId,
    executionId: state.executionId,
    nodeOutputCache: Object.fromEntries(
      [...state.nodeCache].filter(
        ([id]) => state.nodeResults.get(id)?.status !== 'failed',
      ),
    ),
    organizationId: state.workflow.organizationId,
    remainingNodeIds: state.executionOrder
      .slice(state.executionOrder.indexOf(delayNodeId) + 1)
      .filter(
        (id) => !state.completedNodes.has(id) && !state.skippedNodes.has(id),
      ),
    triggerEvent: state.triggerEvent,
    userId: state.workflow.userId,
    workflowId: state.workflow.id,
  };
}

const isAwaitingApproval = traced(
  'isAwaitingApproval',
  async (
    state: ParkedRunState,
    nodeId: string,
    executions: ExecutionReader | undefined,
  ): Promise<boolean> => {
    const execution = await executions?.findOne({
      id: state.executionId,
      isDeleted: false,
      organizationId: state.workflow.organizationId,
    });
    const metadata = execution?.metadata as
      | {
          lastApproval?: { approvedAt?: string; nodeId?: string };
          pendingApproval?: { nodeId?: string; requestedAt?: string };
        }
      | null
      | undefined;
    const pending = metadata?.pendingApproval;
    if (pending?.nodeId !== nodeId) return false;
    // A decision newer than the request means this gate was already resolved.
    const decision = metadata?.lastApproval;
    return !(
      decision?.nodeId === nodeId &&
      String(decision.approvedAt) >= String(pending.requestedAt)
    );
  },
);
