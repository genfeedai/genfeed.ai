import type { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import { resolveFailedGraphNode } from '@api/collections/workflows/utils/workflow-graph-run-result.util';
import {
  isCreditShortfallMessage,
  isRetryableWorkflowErrorMessage,
} from '@api/collections/workflows/utils/workflow-retryable-error.util';
import { getActionDefinition } from '@genfeedai/actions';
import {
  type ExecutableEdge,
  type ExecutableNode,
  getExecutableNodeOperationId,
  type NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';

/**
 * Explicit fail-closed allowlist of synchronous workflow actions known to be
 * safe to repeat on a retried continuation (#13404).
 *
 * Excluded by default (fail closed):
 * - Anything acting outside Genfeed or creating paid media (publishing,
 *   messaging/email, ad writes, TTS, image/video/music generation) — even on
 *   429 or 503.
 * - Database-writing steps that can create duplicate rows on repeat (such as
 *   `article.generation.persist-draft`).
 * - Any unknown or unclassified action.
 *
 * Included text-model steps (`article.generation.generate-drafts`,
 * `article.generation.review-draft`, `article.generation.revise-draft`,
 * `article.review`) do not write to the database and do not reserve/deduct
 * credits on their own; they return `billedCredits` for single settlement once
 * the workflow completes. A timeout may incur a second upstream model call,
 * while the customer is charged at most once.
 */
const SAFE_RETRYABLE_SYNCHRONOUS_ACTION_IDS: ReadonlySet<string> = new Set([
  // Pure read / context load
  'article.generation.load-context',
  'article.review.load-context',
  // Pure compute / idempotent cache invalidation
  'article.generation.finalize',
  'article.generation.invalidate-cache',
  // Stateless text-model steps (settled once on workflow completion)
  'article.generation.generate-drafts',
  'article.generation.review-draft',
  'article.generation.revise-draft',
  'article.review',
]);

export interface WorkflowNodeContinuationLookup {
  hasContinuationForNode(input: {
    executionId: string;
    nodeId: string;
    organizationId: string;
  }): Promise<boolean>;
}

/**
 * Re-opens persisted failed nodes whose failure is retryable and safe to run
 * again on a retried continuation (#13404).
 *
 * Safety invariants:
 * - Completed nodes stay settled in `completedNodes` / `nodeCache`.
 * - Non-retryable failures stay in `nodeResults` (settled as terminal).
 * - Failed nodes that already recorded `creditsUsed > 0` stay terminal.
 * - Failed nodes whose outgoing failure branch already completed stay terminal.
 * - Provider-callback nodes stay terminal if any `WorkflowNodeContinuation` row
 *   exists for `(executionId, nodeId)` (provider already accepted or received
 *   an ambiguous submission), or if continuation lookup is unavailable.
 * - A step refused for lack of credits reopens only when a person resumes the
 *   run, and only as a provider-callback node: those take their hold before the
 *   continuation row, while a synchronous step may act before it charges.
 * - Synchronous and unknown/unclassified actions fail closed unless explicitly
 *   listed in `SAFE_RETRYABLE_SYNCHRONOUS_ACTION_IDS`.
 */
export const reopenRetryableFailedNodes = traced(
  'reopenRetryableFailedNodes',
  async (input: {
    completedNodes: ReadonlySet<string>;
    edges: readonly ExecutableEdge[];
    executionId: string;
    isResumedByPerson: boolean;
    nodeContinuationService?: WorkflowNodeContinuationLookup;
    nodeResults: Map<string, NodeExecutionResult>;
    nodes: readonly ExecutableNode[];
    organizationId: string;
  }): Promise<string[]> => {
    const reopened: string[] = [];

    for (const [nodeId, result] of [...input.nodeResults.entries()]) {
      if (result.status !== 'failed') continue;
      if (result.creditsUsed > 0) continue;
      const error = result.error ?? '';
      const isTopUpRetry =
        input.isResumedByPerson && isCreditShortfallMessage(error);
      if (!isTopUpRetry && !isRetryableWorkflowErrorMessage(error)) continue;
      if (
        hasCompletedFailureBranchTarget(
          nodeId,
          input.edges,
          input.completedNodes,
        )
      )
        continue;

      const node = input.nodes.find((candidate) => candidate.id === nodeId);
      if (!node) continue;

      let actionId: string;
      try {
        actionId = getExecutableNodeOperationId(node);
      } catch {
        // Fail closed when a persisted node references an unknown/retired action.
        continue;
      }
      const action = getActionDefinition(actionId);
      if (action?.completionMode === 'provider-callback') {
        // Fail closed when continuation state cannot be checked, or when any
        // provider submission/continuation row already exists for this node.
        if (!input.nodeContinuationService) continue;
        const hasContinuation =
          await input.nodeContinuationService.hasContinuationForNode({
            executionId: input.executionId,
            nodeId,
            organizationId: input.organizationId,
          });
        if (hasContinuation) continue;
      } else if (
        isTopUpRetry ||
        !SAFE_RETRYABLE_SYNCHRONOUS_ACTION_IDS.has(actionId)
      ) {
        // Fail closed for all synchronous actions not explicitly proven safe
        // to repeat (including publish, TTS, messaging, DB inserts, unknown).
        continue;
      }

      input.nodeResults.delete(nodeId);
      reopened.push(nodeId);
    }

    return reopened;
  },
);

function hasCompletedFailureBranchTarget(
  nodeId: string,
  edges: readonly ExecutableEdge[],
  completedNodes: ReadonlySet<string>,
): boolean {
  return edges.some(
    (edge) =>
      edge.source === nodeId &&
      edge.sourceHandle === 'failure' &&
      completedNodes.has(edge.target),
  );
}

export function restorePersistedGraphBranches(
  graphService: WorkflowExecutionGraphService,
  state: {
    completedNodes: Set<string>;
    nodeCache: Map<string, unknown>;
    nodeResults: Map<string, NodeExecutionResult>;
    skippedNodes: Set<string>;
    workflow: {
      edges: ExecutableEdge[];
      nodes: ExecutableNode[];
    };
  },
): void {
  for (const completedNodeId of state.completedNodes) {
    graphService.pruneFailurePathAfterSuccess(
      completedNodeId,
      state.workflow.edges,
      state.skippedNodes,
      state.completedNodes,
    );
    const completedNode = state.workflow.nodes.find(
      (node) => node.id === completedNodeId,
    );
    if (completedNode?.type === 'condition') {
      graphService.pruneUnreachablePaths(
        completedNodeId,
        graphService.extractBranch(state.nodeCache.get(completedNodeId)),
        state.workflow.edges,
        state.skippedNodes,
        state.completedNodes,
      );
    }
  }
  for (const [failedNodeId, failedResult] of state.nodeResults) {
    if (failedResult.status !== 'failed') continue;
    resolveFailedGraphNode(graphService, {
      completedNodes: state.completedNodes,
      edges: state.workflow.edges,
      error: failedResult.error ?? `Node ${failedNodeId} failed`,
      nodeCache: state.nodeCache,
      nodeId: failedNodeId,
      skippedNodes: state.skippedNodes,
    });
  }
}
