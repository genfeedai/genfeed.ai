import type {
  WorkflowDocument,
  WorkflowVisualNode,
} from '@api/collections/workflows/schemas/workflow.schema';
import { isWorkflowInputNodeType } from '@api/collections/workflows/workflow-node-predicates';
import { readRecord } from '@genfeedai/contracts/constants/type-guards.constant';

type WorkflowGraph = Pick<
  WorkflowDocument,
  'edges' | 'inputVariables' | 'nodes'
>;

/**
 * The text a step will read for one field, as far as it is known before the
 * run: a connected workflow input, a step variable, or the typed setting, in
 * the order the run applies them. `undefined` when an earlier step writes it.
 */
export function resolveStepText(
  workflow: WorkflowGraph,
  nodeId: string,
  field: string,
  inputValues: Record<string, unknown>,
): string | undefined {
  const nodes = workflow.nodes ?? [];
  const readVariable = (key: string): unknown =>
    inputValues[key] ??
    workflow.inputVariables?.find((variable) => variable.key === key)
      ?.defaultValue;
  const readInputNode = (node: WorkflowVisualNode): unknown => {
    const config = readRecord(node.data?.config);
    const name =
      typeof config.inputName === 'string' ? config.inputName : node.id;
    return inputValues[name] ?? config.defaultValue ?? readVariable(name);
  };

  const edge = workflow.edges?.find(
    ({ target, targetHandle }) => target === nodeId && targetHandle === field,
  );
  const source = nodes.find(({ id }) => id === edge?.source);
  if (source) {
    if (!isWorkflowInputNodeType(source.type)) return undefined;
    const value = readInputNode(source);
    if (value !== undefined) return readText(value);
  }

  const config = readRecord(
    nodes.find(({ id }) => id === nodeId)?.data?.config,
  );
  const variable =
    Array.isArray(config.inputVariableKeys) &&
    config.inputVariableKeys.includes(field)
      ? readVariable(field)
      : undefined;
  return readText(
    variable ?? config[field] ?? readRecord(config.parameters)[field],
  );
}

function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}
