import {
  buildWorkflowEtaSnapshot,
  formatEtaDuration,
  formatEtaRange,
  shouldDisplayEta,
} from '@helpers/generation-eta.helper';
import {
  coerceWorkflowItems,
  getWorkflowNodeConfig,
  getWorkflowNodeLabel,
  type WorkflowGraphEdgeLike,
  type WorkflowGraphNodeLike,
} from '@/features/workflows/utils/workflow-graph';

interface WorkflowGraphStateLike {
  edges: unknown;
  nodes: unknown;
}

/**
 * Topology-only signature for workflow ETA estimation. Ignores ephemeral canvas
 * properties (`position`, `selected`, `dragging`, `measured`) so dragging nodes
 * at 60fps produces an identical string and Zustand skips re-rendering.
 */
export function selectWorkflowEstimateTopologyKey(
  state: WorkflowGraphStateLike,
): string {
  const safeNodes = coerceWorkflowItems<WorkflowGraphNodeLike>(state.nodes);
  const safeEdges = coerceWorkflowItems<WorkflowGraphEdgeLike>(state.edges);

  return JSON.stringify({
    edges: safeEdges.map((edge) => [edge.source, edge.target]),
    nodes: safeNodes.map((node) => [
      node.id,
      node.type ?? 'unknown',
      getWorkflowNodeLabel(node),
      getWorkflowNodeConfig(node),
    ]),
  });
}

export function formatWorkflowEstimateLabel(
  state: WorkflowGraphStateLike,
): string | null {
  const safeNodes = coerceWorkflowItems<WorkflowGraphNodeLike>(state.nodes);
  const safeEdges = coerceWorkflowItems<WorkflowGraphEdgeLike>(state.edges);

  const workflowEstimate = buildWorkflowEtaSnapshot({
    currentPhase: 'Queued',
    edges: safeEdges.map((edge) => ({
      source: edge.source,
      target: edge.target,
    })),
    nodes: safeNodes.map((node) => ({
      config: getWorkflowNodeConfig(node),
      id: node.id,
      label: getWorkflowNodeLabel(node),
      type: node.type ?? 'unknown',
    })),
  });

  if (!shouldDisplayEta(workflowEstimate)) {
    return null;
  }

  const estimatedDurationMs = workflowEstimate.estimatedDurationMs;
  if (!estimatedDurationMs) {
    return null;
  }

  return workflowEstimate.etaConfidence === 'low'
    ? `Usually ${formatEtaRange(estimatedDurationMs)}`
    : `Typical run ~${formatEtaDuration(estimatedDurationMs)}`;
}
