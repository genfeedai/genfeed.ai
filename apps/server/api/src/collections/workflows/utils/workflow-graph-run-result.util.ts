import type {
  ExecutableEdge,
  ExecutionRunResult,
  NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';

export type FailedNodeGraphPruner = {
  hasFailureEdge: (nodeId: string, edges: ExecutableEdge[]) => boolean;
  pruneSuccessPathsAfterFailure: (
    nodeId: string,
    edges: ExecutableEdge[],
    skippedNodes: Set<string>,
    completedNodes: Set<string>,
  ) => void;
  skipDownstreamNodes: (
    nodeId: string,
    edges: ExecutableEdge[],
    skippedNodes: Set<string>,
    completedNodes: Set<string>,
  ) => void;
};

export function resolveFailedGraphNode(
  graphService: FailedNodeGraphPruner,
  input: {
    completedNodes: Set<string>;
    edges: ExecutableEdge[];
    error: string;
    nodeCache: Map<string, unknown>;
    nodeId: string;
    skippedNodes: Set<string>;
  },
): void {
  const nodeOutputs = Object.fromEntries(input.nodeCache);
  input.completedNodes.add(input.nodeId);
  input.nodeCache.set(input.nodeId, {
    failure: {
      error: input.error,
      failedNodeId: input.nodeId,
      nodeOutputs,
    },
  });
  if (graphService.hasFailureEdge(input.nodeId, input.edges)) {
    graphService.pruneSuccessPathsAfterFailure(
      input.nodeId,
      input.edges,
      input.skippedNodes,
      input.completedNodes,
    );
    return;
  }
  graphService.skipDownstreamNodes(
    input.nodeId,
    input.edges,
    input.skippedNodes,
    input.completedNodes,
  );
}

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

export const rehydrateSuspendedGraphNodes = traced(
  'rehydrateSuspendedGraphNodes',
  async (input: {
    completedNodes: Set<string>;
    deferredNodes: Set<string>;
    hydrate: () => Promise<number>;
    nodeResults: Map<string, NodeExecutionResult>;
    pending: string[];
    restoreBranches: () => void;
    suspendedNodes: Set<string>;
  }): Promise<{ creditsDelta: number; madeProgress: boolean }> => {
    const runningSnapshots = new Map<string, NodeExecutionResult>();
    for (const nodeId of input.suspendedNodes) {
      const existing = input.nodeResults.get(nodeId);
      if (existing?.status === 'running') {
        runningSnapshots.set(nodeId, existing);
        input.nodeResults.delete(nodeId);
      }
    }
    const creditsDelta = await input.hydrate();
    for (const [nodeId, snapshot] of runningSnapshots) {
      if (!input.nodeResults.has(nodeId)) {
        input.nodeResults.set(nodeId, snapshot);
      }
    }
    let hydratedAny = false;
    for (const nodeId of [...input.suspendedNodes]) {
      if (
        input.completedNodes.has(nodeId) ||
        input.nodeResults.get(nodeId)?.status === 'failed'
      ) {
        input.suspendedNodes.delete(nodeId);
        input.deferredNodes.delete(nodeId);
        hydratedAny = true;
      }
    }
    if (hydratedAny) {
      input.restoreBranches();
    }
    let requeuedAny = false;
    for (const nodeId of [...input.deferredNodes]) {
      input.suspendedNodes.delete(nodeId);
      input.deferredNodes.delete(nodeId);
      if (!input.pending.includes(nodeId)) {
        input.pending.push(nodeId);
      }
      requeuedAny = true;
    }
    return { creditsDelta, madeProgress: hydratedAny || requeuedAny };
  },
);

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
