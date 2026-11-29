/**
 * The format of a catalog workflow: `workflows/<key>/workflow.json` in
 * genfeedai/catalog, pinned into this repository's `workflows/` by
 * `scripts/sync-product-workflows.ts`. The catalog's `scripts/validate.mjs`
 * enforces the same rules without a dependency; this one also knows the
 * actions the running app can execute.
 */

export const WORKFLOW_CATALOG_NODE_TYPES = [
  'genfeedAction',
  'reviewGate',
  'workflowInput',
] as const;

export const WORKFLOW_CATALOG_INPUT_TYPES = [
  'audio',
  'image',
  'json',
  'number',
  'select',
  'text',
  'video',
] as const;

export type WorkflowCatalogNodeType =
  (typeof WORKFLOW_CATALOG_NODE_TYPES)[number];

export interface WorkflowCatalogInputVariable {
  defaultValue?: unknown;
  description?: string;
  key: string;
  label: string;
  required: boolean;
  type: (typeof WORKFLOW_CATALOG_INPUT_TYPES)[number];
  validation?: Record<string, unknown>;
}

export interface WorkflowCatalogNode {
  data: {
    config: Record<string, unknown>;
    inputVariableKeys?: string[];
    label: string;
  };
  id: string;
  position: { x: number; y: number };
  type: WorkflowCatalogNodeType;
}

export interface WorkflowCatalogEdge {
  id: string;
  source: string;
  sourceHandle?: string;
  target: string;
  targetHandle?: string;
}

/** One `workflow.json`, as written in the catalog. */
export interface WorkflowCatalogWorkflow {
  category: string;
  changeSummary?: string;
  description: string;
  edges?: WorkflowCatalogEdge[];
  icon?: string;
  inputVariables?: WorkflowCatalogInputVariable[];
  isScheduleEnabled?: boolean;
  key: string;
  label: string;
  nodes: WorkflowCatalogNode[];
  routine?: Record<string, unknown>;
  schedule?: string;
  timezone?: string;
  version?: number;
}

export interface WorkflowCatalogValidationOptions {
  /** Every action id the running app can execute. Left out, action ids are not checked. */
  knownActionIds?: ReadonlySet<string>;
}

const FIELDS = new Set([
  'category',
  'changeSummary',
  'description',
  'edges',
  'icon',
  'inputVariables',
  'isScheduleEnabled',
  'key',
  'label',
  'nodes',
  'routine',
  'schedule',
  'timezone',
  'version',
]);
const KEY_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

/**
 * Every reason a catalog workflow is refused. An empty list means it is valid.
 * A workflow that names a node type, an input type or an action the running
 * app does not know is refused whole, so a pinned version is never half loaded.
 */
export function workflowCatalogProblems(
  workflow: unknown,
  options: WorkflowCatalogValidationOptions = {},
): string[] {
  if (!isObject(workflow)) return ['must be a JSON object'];
  const problems: string[] = [];

  for (const field of Object.keys(workflow)) {
    if (!FIELDS.has(field)) problems.push(`unknown field "${field}"`);
  }
  if (typeof workflow.key !== 'string' || !KEY_PATTERN.test(workflow.key)) {
    problems.push('key must be lower-case letters, digits and hyphens');
  }
  for (const field of ['label', 'description', 'category'] as const) {
    if (!isText(workflow[field]))
      problems.push(`${field} must be a non-empty string`);
  }
  for (const field of [
    'icon',
    'schedule',
    'timezone',
    'changeSummary',
  ] as const) {
    if (field in workflow && !isText(workflow[field]))
      problems.push(`${field} must be a non-empty string`);
  }
  if (
    'isScheduleEnabled' in workflow &&
    typeof workflow.isScheduleEnabled !== 'boolean'
  )
    problems.push('isScheduleEnabled must be a boolean');
  if (
    'version' in workflow &&
    !(Number.isInteger(workflow.version) && Number(workflow.version) >= 1)
  )
    problems.push('version must be a positive integer');
  if ('routine' in workflow && !isObject(workflow.routine))
    problems.push('routine must be an object');

  const variables = workflow.inputVariables ?? [];
  if (!Array.isArray(variables)) {
    problems.push('inputVariables must be an array');
  } else {
    const keys = new Set<string>();
    for (const variable of variables) {
      if (
        !isObject(variable) ||
        !isText(variable.key) ||
        !isText(variable.label)
      ) {
        problems.push('every input variable needs a key and a label');
        continue;
      }
      if (keys.has(variable.key))
        problems.push(`input variable "${variable.key}" is used twice`);
      keys.add(variable.key);
      if (
        !(WORKFLOW_CATALOG_INPUT_TYPES as readonly unknown[]).includes(
          variable.type,
        )
      )
        problems.push(`input variable "${variable.key}" has an unknown type`);
      if (typeof variable.required !== 'boolean')
        problems.push(`input variable "${variable.key}" needs required`);
    }
  }

  if (!Array.isArray(workflow.nodes) || workflow.nodes.length === 0) {
    problems.push('nodes must be a non-empty array');
    return problems;
  }
  const nodeIds = new Set<string>();
  for (const node of workflow.nodes) {
    if (!isObject(node) || !isText(node.id)) {
      problems.push('every node needs an id');
      continue;
    }
    if (nodeIds.has(node.id))
      problems.push(`node id "${node.id}" is used twice`);
    nodeIds.add(node.id);
    if (
      !(WORKFLOW_CATALOG_NODE_TYPES as readonly unknown[]).includes(node.type)
    )
      problems.push(
        `node "${node.id}" has an unknown type "${String(node.type)}"`,
      );
    const position = node.position;
    if (
      !isObject(position) ||
      typeof position.x !== 'number' ||
      typeof position.y !== 'number'
    )
      problems.push(`node "${node.id}" needs a numeric position`);
    const data = node.data;
    if (!isObject(data) || !isText(data.label) || !isObject(data.config)) {
      problems.push(`node "${node.id}" needs data with a label and a config`);
    } else if (node.type === 'genfeedAction') {
      const actionId = data.config.actionId;
      if (!isText(actionId)) {
        problems.push(
          `node "${node.id}" is an action and needs config.actionId`,
        );
      } else if (
        options.knownActionIds &&
        !options.knownActionIds.has(actionId)
      ) {
        problems.push(
          `node "${node.id}" names the unknown action "${actionId}"`,
        );
      }
    }
  }

  const edges = workflow.edges ?? [];
  if (!Array.isArray(edges)) {
    problems.push('edges must be an array');
  } else {
    const edgeIds = new Set<string>();
    for (const edge of edges) {
      if (
        !isObject(edge) ||
        !isText(edge.id) ||
        !isText(edge.source) ||
        !isText(edge.target)
      ) {
        problems.push('every edge needs an id, a source and a target');
        continue;
      }
      if (edgeIds.has(edge.id))
        problems.push(`edge id "${edge.id}" is used twice`);
      edgeIds.add(edge.id);
      for (const end of [edge.source, edge.target]) {
        if (!nodeIds.has(end))
          problems.push(
            `edge "${edge.id}" points at the missing node "${end}"`,
          );
      }
    }
  }
  return problems;
}
