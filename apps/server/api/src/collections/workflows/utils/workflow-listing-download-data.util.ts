import type { WorkflowDocument } from '@api/collections/workflows/schemas/workflow.schema';

/**
 * What a workflow listing carries for the install: the graph and the input
 * variables an agent fills, plus the description, icon and category. Icon and
 * category live in the workflow's metadata (the row has no such columns).
 */
export function buildWorkflowListingDownloadData(
  workflow: Pick<
    WorkflowDocument,
    'description' | 'edges' | 'inputVariables' | 'label' | 'metadata' | 'nodes'
  >,
) {
  const { category, icon } = workflow.metadata ?? {};
  return {
    ...(typeof category === 'string' ? { category } : {}),
    description: workflow.description,
    edges: workflow.edges || [],
    ...(typeof icon === 'string' ? { icon } : {}),
    inputVariables: workflow.inputVariables ?? [],
    name: workflow.label,
    nodes: workflow.nodes || [],
    version: 1,
  };
}
