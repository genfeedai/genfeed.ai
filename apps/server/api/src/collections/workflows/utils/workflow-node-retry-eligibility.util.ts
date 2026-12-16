import { isRetryableWorkflowErrorMessage } from '@api/collections/workflows/utils/workflow-retryable-error.util';
import { getActionDefinition } from '@genfeedai/actions';
import {
  type ExecutableEdge,
  type ExecutableNode,
  getExecutableNodeOperationId,
  type NodeExecutionResult,
} from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';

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
 */
export const reopenRetryableFailedNodes = traced(
  'reopenRetryableFailedNodes',
  async (input: {
    completedNodes: ReadonlySet<string>;
    edges: readonly ExecutableEdge[];
    executionId: string;
    nodeContinuationService?: WorkflowNodeContinuationLookup;
    nodeResults: Map<string, NodeExecutionResult>;
    nodes: readonly ExecutableNode[];
    organizationId: string;
  }): Promise<string[]> => {
    const reopened: string[] = [];

    for (const [nodeId, result] of [...input.nodeResults.entries()]) {
      if (result.status !== 'failed') continue;
      if (result.creditsUsed > 0) continue;
      if (!isRetryableWorkflowErrorMessage(result.error ?? '')) continue;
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

      const actionId = getExecutableNodeOperationId(node);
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
