const NODES_FAILED_PREFIX_PATTERN = /^Nodes failed: [\w.-]+: /;

/**
 * A failed workflow graph reports `Nodes failed: <node>: <reason>`. The node
 * id is an internal step name; a person sees only the reason.
 */
export function toWorkflowFailureReason(workflowError: string): string {
  return workflowError.replace(NODES_FAILED_PREFIX_PATTERN, '');
}
