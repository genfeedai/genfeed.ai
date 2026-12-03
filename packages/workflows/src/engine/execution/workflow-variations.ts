import type { ExecutableWorkflow, NodeExecutionResult } from '../types';

export function createSkippedNodeResult(
  nodeId: string,
  startedAt: Date,
): NodeExecutionResult {
  return {
    nodeId,
    startedAt,
    completedAt: new Date(),
    status: 'skipped',
    creditsUsed: 0,
    retryCount: 0,
  };
}

export class InvalidWorkflowVariationsError extends Error {}

/**
 * Variation indices are one-based, contiguous and can label multiple nodes
 * in the same branch. Unlabelled shared steps remain enabled. An unlabelled
 * downstream step reached only through omitted variants is skipped as well.
 */
export function planWorkflowVariations(
  workflow: ExecutableWorkflow,
  requested: unknown,
): { workflow: ExecutableWorkflow; skippedNodeIds: ReadonlySet<string> } {
  const ranks = new Set(
    workflow.nodes.flatMap((node) =>
      node.variationIndex === undefined ? [] : [node.variationIndex],
    ),
  );
  for (const rank of ranks) {
    if (!Number.isInteger(rank) || rank < 1 || rank > ranks.size) {
      throw new InvalidWorkflowVariationsError(
        'Workflow variation indices must be consecutive integers starting at 1',
      );
    }
  }

  const count = requested === undefined ? ranks.size : requested;
  if (
    typeof count !== 'number' ||
    !Number.isInteger(count) ||
    (requested !== undefined && (count < 1 || count > ranks.size))
  ) {
    throw new InvalidWorkflowVariationsError(
      ranks.size > 0
        ? `Workflow variations must be an integer from 1 to ${ranks.size}`
        : 'This workflow does not support variations',
    );
  }

  const skippedNodeIds = new Set(
    workflow.nodes
      .filter((node) => (node.variationIndex ?? 0) > count)
      .map((node) => node.id),
  );
  if (skippedNodeIds.size === 0) return { skippedNodeIds, workflow };

  const parents = new Map<string, Set<string>>();
  for (const { source, target } of workflow.edges) {
    const incoming = parents.get(target) ?? new Set<string>();
    incoming.add(source);
    parents.set(target, incoming);
  }

  // Propagate through descendants fed exclusively by disabled branches, but
  // keep fan-in steps that can still consume outputs from an enabled branch.
  const descendants = new Map<string, Set<string>>();
  for (const { source, target } of workflow.edges) {
    const outgoing = descendants.get(source) ?? new Set<string>();
    outgoing.add(target);
    descendants.set(source, outgoing);
  }
  for (const id of skippedNodeIds) {
    for (const target of descendants.get(id) ?? []) {
      const incoming = parents.get(target);
      if (
        incoming &&
        [...incoming].every((source) => skippedNodeIds.has(source))
      ) {
        skippedNodeIds.add(target);
      }
    }
  }

  return {
    skippedNodeIds,
    workflow: {
      ...workflow,
      edges: workflow.edges.filter(
        ({ source, target }) =>
          !skippedNodeIds.has(source) && !skippedNodeIds.has(target),
      ),
      lockedNodeIds: workflow.lockedNodeIds.filter(
        (id) => !skippedNodeIds.has(id),
      ),
      nodes: workflow.nodes.filter(({ id }) => !skippedNodeIds.has(id)),
    },
  };
}

/** Only opted-in definitions reserve the otherwise ordinary variables key. */
export function planWorkflowInputVariations(
  workflow: ExecutableWorkflow,
  inputValues: Record<string, unknown>,
): ReturnType<typeof planWorkflowVariations> {
  const hasVariants = workflow.nodes.some(
    ({ variationIndex }) => variationIndex !== undefined,
  );
  return planWorkflowVariations(
    workflow,
    hasVariants ? inputValues.variations : undefined,
  );
}
