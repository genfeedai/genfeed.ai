import type {
  ExecutableEdge,
  ExecutableNode,
  NodeExecutionResult,
} from '../types';
import { resolveConditionBranchOutput } from './branch-routing';
import { isWorkflowEdgeActive } from './failure-routing';

function addInput(
  inputs: Map<string, unknown>,
  handle: string,
  value: unknown,
): void {
  if (!inputs.has(handle)) {
    inputs.set(handle, value);
    return;
  }
  const existing = inputs.get(handle);
  inputs.set(
    handle,
    Array.isArray(existing) ? [...existing, value] : [existing, value],
  );
}

/**
 * What a node receives from the finished nodes wired to it. The in-memory
 * engine and the durable server runner both read their edges here, so a
 * workflow cannot get different inputs from the two.
 */
export function gatherNodeInputs(
  node: ExecutableNode,
  edges: readonly ExecutableEdge[],
  cache: ReadonlyMap<string, unknown>,
  results: ReadonlyMap<string, Pick<NodeExecutionResult, 'status'>>,
): Map<string, unknown> {
  const inputs = new Map<string, unknown>();

  for (const edge of edges) {
    if (edge.target !== node.id || !isWorkflowEdgeActive(edge, results)) {
      continue;
    }
    const output = cache.get(edge.source);
    if (output === undefined) {
      continue;
    }

    const handle = edge.targetHandle ?? edge.source;
    const branch = resolveConditionBranchOutput(edge.sourceHandle, output);
    if (branch.isBranch) {
      if (branch.isTaken) {
        addInput(inputs, handle, branch.value);
      }
      continue;
    }

    if (output !== null && typeof output === 'object') {
      const fields = output as Record<string, unknown>;
      const sourceKey = edge.sourceHandle ?? edge.targetHandle;
      if (sourceKey && sourceKey in fields) {
        addInput(inputs, handle, fields[sourceKey]);
        continue;
      }
      // A named handle the object does not carry is a mis-wired multi-output
      // node, so the edge stays closed.
      if (edge.sourceHandle !== undefined) {
        continue;
      }
    } else if (output === null && edge.sourceHandle !== undefined) {
      continue;
    }

    // A text or number has no keys to name: the editor still stamps a handle
    // id on it (a prompt step's `prompt`), so the whole value is delivered.
    addInput(inputs, handle, output);
  }

  return inputs;
}
