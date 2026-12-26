import {
  MCP_CREDIT_COST_META_KEY,
  MCP_CREDIT_PRICING_META_KEY,
  type McpToolOutput,
  toMcpTool,
} from '../../adapters/to-mcp-tool';
import type {
  McpDeclaredRun,
  McpSplitOperation,
  McpSplitToolSpec,
  McpStandardCall,
  McpWorkflowToolSource,
} from '../../interfaces/mcp-separate-tool.interface';
import type { ToolParameterSchema } from '../../interfaces/tool-definition.interface';
import { canStartPublishing } from '../curated-action-catalog';
import { rewriteSchemaDescriptions } from '../mcp-catalog/references';
import {
  getMcpCatalogOperations,
  getRetiredMcpCatalogTool,
} from '../mcp-catalog-calls';
import { MCP_ORGANIZATION_ARGUMENT } from '../mcp-organization';
import { McpToolInputError } from '../mcp-tool-input-error';
import { getToolByName } from '../tool-registry';
import { isOpenWorldSeparateTool } from './open-world';
import {
  SEPARATE_EXCLUDED_OPERATIONS,
  SEPARATE_EXCLUDED_WORKFLOWS,
  SEPARATE_TOOL_NAMES,
} from './operation-names';
import { SEPARATE_DESCRIPTIONS } from './separate-descriptions';
import { rewriteSeparateToolReferences } from './separate-references';
import { MCP_SPLIT_TOOLS } from './split-operations';
import { separateWriteHints } from './write-hints';

/** Every catalog workflow tool is named after its key with this prefix. */
export const SEPARATE_WORKFLOW_TOOL_PREFIX = 'run_';
const WORKFLOW_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SENTENCE_END_PATTERN = /[.!?]$/;
const VALUE_LIST_PATTERN = /^\w+:/;
/** The sentences `describeAction` adds for the shared hints. */
const OPEN_WORLD_SENTENCE = ' Reaches services outside Genfeed.';
const WRITE_SENTENCE = /(?:Read-only|Adds data|Changes existing data)\.(?= |$)/;
/** Where the sentences on effects and price begin. */
const SHARED_SENTENCES =
  /(?:Variable cost:|Cost comes from|Read-only\.|Adds data\.|Changes existing data\.)/;
const CREDIT_VALUE_PATTERN = / ?1 credit is \$0\.01\.?/g;

interface SeparateBinding {
  executes: string;
  operation?: McpSplitOperation;
  spec?: McpSplitToolSpec;
}

const SPLIT_BY_NAME = new Map(
  MCP_SPLIT_TOOLS.map((spec) => [spec.executes, spec]),
);

const BINDINGS = new Map<string, SeparateBinding>(
  MCP_SPLIT_TOOLS.flatMap((spec) =>
    spec.operations.map(
      (operation) =>
        [operation.name, { executes: spec.executes, operation, spec }] as const,
    ),
  ),
);

type Decorate = (tool: McpToolOutput) => McpToolOutput;

function text(value: string): string {
  return rewriteSeparateToolReferences(value).replace(CREDIT_VALUE_PATTERN, '');
}

function titleOf(name: string): string {
  const words = name.replaceAll('_', ' ');
  return `${words[0].toUpperCase()}${words.slice(1)}`
    .replace(/\b(3d|ai|x)\b/g, (word) => word.toUpperCase())
    .replace(/\byoutube\b/g, 'YouTube')
    .replace(/\binstagram\b/g, 'Instagram')
    .replace(/\blinkedin\b/gi, 'LinkedIn')
    .replace(/\btiktok\b/g, 'TikTok');
}

/** The schema of an operation, from the option its merged tool lists for it. */
function operationSchema(
  source: McpToolOutput,
  spec?: McpSplitToolSpec,
  operation?: McpSplitOperation,
): ToolParameterSchema {
  if (!spec || !operation) return source.inputSchema;
  const {
    allOf: _allOf,
    anyOf: _anyOf,
    oneOf: _oneOf,
    ...base
  } = source.inputSchema as ToolParameterSchema & Record<string, unknown>;
  const container = spec.container
    ? (base.properties[spec.container] as ToolParameterSchema)
    : (base as ToolParameterSchema);
  const properties = Object.fromEntries(
    operation.fields.map((field) => {
      const schema = container.properties[field];
      if (schema === undefined) {
        throw new Error(`${spec.executes} has no field ${field}`);
      }
      return [field, fieldSchema(field, schema, spec, operation)];
    }),
  );
  const sourceRequired = (container.required ?? []).filter((field) =>
    operation.fields.includes(field),
  );
  return {
    ...base,
    additionalProperties: false,
    properties: {
      ...properties,
      ...(base.properties[MCP_ORGANIZATION_ARGUMENT]
        ? {
            [MCP_ORGANIZATION_ARGUMENT]:
              base.properties[MCP_ORGANIZATION_ARGUMENT],
          }
        : {}),
    },
    required: [...new Set([...sourceRequired, ...(operation.required ?? [])])],
    ...(operation.requiredOneOf
      ? {
          oneOf: operation.requiredOneOf.map((field) => ({
            required: [field],
          })),
        }
      : {}),
  } as ToolParameterSchema;
}

function fieldSchema(
  field: string,
  schema: unknown,
  spec: McpSplitToolSpec,
  operation: McpSplitOperation,
): unknown {
  const parts = operation.parts?.[field];
  const source = schema as ToolParameterSchema;
  const narrowed = parts
    ? {
        ...source,
        properties: Object.fromEntries(
          parts.map((part) => [part, source.properties[part]]),
        ),
      }
    : schema;
  const note = operation.notes?.[field] ?? spec.notes?.[field];
  return note
    ? { ...(narrowed as object), description: note }
    : withoutPickerLabel(narrowed, spec);
}

/** Drops "create only:" and the like, which name a picker value no longer there. */
function withoutPickerLabel(schema: unknown, spec: McpSplitToolSpec): unknown {
  if (schema === null || typeof schema !== 'object') return schema;
  const { description } = schema as { description?: unknown };
  if (typeof description !== 'string') return schema;
  const value = spec.operations
    .map((operation) => operation.value)
    .sort((a, b) => b.length - a.length)
    .join('|');
  const label = new RegExp(
    `^(?:for |only with action=)?(?:${value})(?:(?:,| and| or|, and)? (?:${value}))*(?: only)?[:.,] *`,
    'i',
  );
  const stripped = description.replace(label, '');
  if (stripped === description || stripped === '') return schema;
  // "assets: …" lists values, which stay as they are written.
  const wording = VALUE_LIST_PATTERN.test(stripped)
    ? stripped
    : `${stripped[0].toUpperCase()}${stripped.slice(1)}`;
  return { ...schema, description: wording };
}

function annotationsOf(
  source: McpToolOutput,
  name: string,
  operation?: McpSplitOperation,
): McpToolOutput['annotations'] {
  const startsPublishing = canStartPublishing(source.name);
  const { destructiveHint, readOnlyHint } = separateWriteHints(name, {
    destructiveHint:
      operation?.isDestructive ?? source.annotations.destructiveHint === true,
    readOnlyHint:
      operation?.isReadOnly ?? source.annotations.readOnlyHint === true,
  });
  return {
    ...source.annotations,
    destructiveHint: !readOnlyHint && (startsPublishing || destructiveHint),
    idempotentHint: readOnlyHint || source.annotations.idempotentHint === true,
    openWorldHint:
      startsPublishing ||
      isOpenWorldSeparateTool(name, source.annotations.openWorldHint === true),
    readOnlyHint,
  };
}

/** The plain text of an operation, before the shared sentences. */
function plainDescription(executes: string, description: string): string {
  const purpose = SEPARATE_DESCRIPTIONS[executes];
  if (!purpose) return description;
  const start = description.search(SHARED_SENTENCES);
  return start < 0 ? purpose : `${purpose} ${description.slice(start)}`;
}

/** Makes the sentences about the shared hints say what the hints here say. */
function describeHints(
  description: string,
  {
    destructiveHint,
    openWorldHint,
    readOnlyHint,
  }: McpToolOutput['annotations'],
): string {
  const effect = destructiveHint ? 'Changes existing data.' : 'Adds data.';
  const worded = description.replace(
    WRITE_SENTENCE,
    readOnlyHint ? 'Read-only.' : effect,
  );
  return openWorldHint ? worded : worded.replace(OPEN_WORLD_SENTENCE, '');
}

function separateTool(
  source: McpToolOutput,
  description: string,
  name: string,
  spec?: McpSplitToolSpec,
  operation?: McpSplitOperation,
): McpToolOutput {
  const annotations = annotationsOf(source, name, operation);
  return {
    ...source,
    annotations,
    description: text(describeHints(description, annotations)),
    inputSchema: rewriteSchemaDescriptions(
      operationSchema(source, spec, operation),
      text,
    ),
    name,
    title: name === source.name ? source.title : titleOf(name),
  };
}

/** The tools of one original operation: one, or one per value it picks from. */
function toolsOf(source: McpToolOutput, description: string): McpToolOutput[] {
  if (SEPARATE_EXCLUDED_OPERATIONS.has(source.name)) return [];
  const spec = SPLIT_BY_NAME.get(source.name);
  if (!spec) {
    const name = SEPARATE_TOOL_NAMES[source.name] ?? source.name;
    return [
      separateTool(source, plainDescription(source.name, description), name),
    ];
  }
  return spec.operations.map((operation) =>
    separateTool(
      source,
      operation.description,
      operation.name,
      spec,
      operation,
    ),
  );
}

/**
 * One tool per operation, from the tools the standard endpoint lists to the
 * same connection. An action the connection may not use is absent there, so it
 * is absent here.
 */
export function toSeparateMcpTools(
  standardTools: readonly McpToolOutput[],
  decorate: Decorate = (tool) => tool,
): McpToolOutput[] {
  return standardTools.flatMap((tool) => {
    const operations = getMcpCatalogOperations(tool.name);
    if (operations.length === 0) return toolsOf(tool, tool.description);
    const options = (
      tool.inputSchema.properties.input as {
        anyOf: Array<{ description: string; title: string }>;
      }
    ).anyOf;
    return options.flatMap((option) => {
      const operation = operations.find((item) => item.action === option.title);
      const definition = operation && getToolByName(operation.executionName);
      return definition
        ? toolsOf(decorate(toMcpTool(definition)), option.description)
        : [];
    });
  });
}

/** Whether a connection that lists these standard tools may run workflows. */
export function canRunCatalogWorkflows(
  standardTools: readonly McpToolOutput[],
): boolean {
  const tool = standardTools.find(({ name }) => name === 'manage_workflow');
  const action = tool?.inputSchema.properties.action as
    | { enum?: string[] }
    | undefined;
  return action?.enum?.includes('execute') === true;
}

function inputSchemaType(type: string): Record<string, unknown> {
  switch (type) {
    case 'number':
      return { type: 'number' };
    case 'boolean':
      return { type: 'boolean' };
    case 'json':
      return {};
    default:
      return { type: 'string' };
  }
}

function workflowInputs(workflow: McpWorkflowToolSource): ToolParameterSchema {
  return {
    additionalProperties: false,
    properties: Object.fromEntries(
      workflow.inputs.map((input) => [
        input.key,
        {
          ...inputSchemaType(input.type),
          description: input.accepts
            ? `${input.label}. A Library asset id or a URL.`
            : `${input.label}.`,
          ...(input.defaultValue !== undefined
            ? { default: input.defaultValue }
            : {}),
        },
      ]),
    ),
    required: workflow.inputs
      .filter((input) => input.required && input.defaultValue === undefined)
      .map((input) => input.key),
    type: 'object',
  };
}

/** What the tool of a workflow says a run of it does. */
export function declaredWorkflowRun(
  workflow: McpWorkflowToolSource,
): McpDeclaredRun {
  return {
    effect: workflow.effect,
    isDestructive: workflow.isDestructive || workflow.effect !== 'internal',
    isOpenWorld:
      workflow.isOpenWorld ||
      workflow.effect !== 'internal' ||
      workflow.inputs.some(({ accepts }) => accepts !== undefined),
  };
}

function workflowTool(
  workflow: McpWorkflowToolSource,
  source: McpToolOutput,
): McpToolOutput {
  const isExternal = workflow.effect === 'external';
  const { isDestructive, isOpenWorld } = declaredWorkflowRun(workflow);
  const inputs = workflowInputs(workflow);
  const hasInputs = workflow.inputs.length > 0;
  const summary = workflow.description.trim();
  const { organization } = source.inputSchema.properties;
  // The price is the workflow's own, so the starter's own cost would mislead.
  const {
    [MCP_CREDIT_COST_META_KEY]: _cost,
    [MCP_CREDIT_PRICING_META_KEY]: _pricing,
    ...meta
  } = source._meta;
  return {
    ...source,
    _meta: meta,
    annotations: {
      destructiveHint: isDestructive,
      idempotentHint: false,
      openWorldHint: isOpenWorld,
      readOnlyHint: false,
    },
    description: [
      SENTENCE_END_PATTERN.test(summary) ? summary : `${summary}.`,
      'Starts a run in the workspace and may use credits.',
      isExternal
        ? 'It has a step that can publish or send outside Genfeed, so it waits for the person to approve it first.'
        : 'It publishes and sends nothing.',
      ...(isDestructive && !isExternal
        ? [
            'It can change saved content or bill a provider account the organization connected.',
          ]
        : []),
      'Follow the run with get_workflow_run.',
    ].join(' '),
    inputSchema: rewriteSchemaDescriptions(
      {
        additionalProperties: false,
        properties: {
          brandId: {
            description:
              'Brand the run belongs to, from get_brands. Required when the organization has more than one brand.',
            type: 'string',
          },
          ...(hasInputs
            ? { inputs: { ...inputs, description: 'What the workflow needs.' } }
            : {}),
          ...(workflow.variations > 1
            ? {
                variations: {
                  description: `How many versions to make, 1 to ${workflow.variations}. Each one uses credits. Omit for all of them.`,
                  maximum: workflow.variations,
                  minimum: 1,
                  type: 'integer',
                },
              }
            : {}),
          organization,
        },
        required: inputs.required?.length ? ['inputs'] : [],
        type: 'object',
      } as ToolParameterSchema,
      text,
    ),
    name: separateWorkflowToolName(workflow.id),
    title: workflow.name,
  };
}

export function separateWorkflowToolName(workflowKey: string): string {
  return `${SEPARATE_WORKFLOW_TOOL_PREFIX}${workflowKey.replaceAll('-', '_')}`;
}

/**
 * One tool per catalog workflow, with hints taken from what its steps do. A
 * workflow whose effect cannot be determined gets no tool.
 */
export function toSeparateWorkflowTools(
  workflows: readonly McpWorkflowToolSource[],
  decorate: Decorate = (tool) => tool,
): McpToolOutput[] {
  const definition = getToolByName('execute_workflow');
  if (!definition) throw new Error('execute_workflow is not defined');
  const source = decorate(toMcpTool(definition));
  return workflows
    .filter(
      ({ effect, id }) =>
        (effect === 'internal' || effect === 'external') &&
        WORKFLOW_KEY_PATTERN.test(id) &&
        !SEPARATE_EXCLUDED_WORKFLOWS.has(id),
    )
    .map((workflow) => workflowTool(workflow, source));
}

function executionBinding(name: string): SeparateBinding | undefined {
  const split = BINDINGS.get(name);
  if (split) return split;
  const renamed = Object.entries(SEPARATE_TOOL_NAMES).find(
    ([, separateName]) => separateName === name,
  );
  const executes = renamed?.[0] ?? name;
  // An original name is callable only where it is also the listed name.
  if (
    !renamed &&
    (SEPARATE_TOOL_NAMES[name] !== undefined || SPLIT_BY_NAME.has(name))
  )
    return undefined;
  if (
    SEPARATE_EXCLUDED_OPERATIONS.has(executes) ||
    getMcpCatalogOperations(executes).length > 0 ||
    !getToolByName(executes)?.surfaces.mcp
  )
    return undefined;
  return { executes };
}

/** The original operation a listed tool runs, for its result schema. */
export function separateToolExecutes(name: string): string | undefined {
  return executionBinding(name)?.executes;
}

/**
 * The call on the standard endpoint that a separate tool stands for. Every
 * permission, tenant and approval check then runs on that call, unchanged.
 */
export function toStandardMcpCall(
  name: string,
  args: Record<string, unknown>,
): McpStandardCall | undefined {
  const binding = executionBinding(name);
  if (!binding) return undefined;
  const { [MCP_ORGANIZATION_ARGUMENT]: organization, ...fields } = args;
  const { operation, spec } = binding;
  let input = fields;
  if (operation && spec) {
    // Only this operation's fields: a picker value sent along is refused.
    const stray = Object.keys(fields).find(
      (field) => !operation.fields.includes(field),
    );
    if (stray !== undefined) {
      throw new McpToolInputError(`${name} does not take ${stray}.`, stray);
    }
    input = {
      ...(spec.container ? { [spec.container]: fields } : fields),
      [spec.picker]: operation.value,
    };
  }
  return withOrganization(binding.executes, input, organization);
}

function withOrganization(
  executionName: string,
  input: Record<string, unknown>,
  organization: unknown,
): McpStandardCall {
  const scope =
    organization === undefined
      ? {}
      : { [MCP_ORGANIZATION_ARGUMENT]: organization };
  const merged = getRetiredMcpCatalogTool(executionName);
  return merged
    ? {
        arguments: { action: merged.action, input, ...scope },
        name: merged.canonicalName,
      }
    : { arguments: { ...input, ...scope }, name: executionName };
}

/** The standard call that runs one catalog workflow. */
export function toStandardWorkflowCall(
  workflowKey: string,
  args: Record<string, unknown>,
): McpStandardCall {
  return withOrganization(
    'execute_workflow',
    {
      ...(args.brandId === undefined ? {} : { brandId: args.brandId }),
      ...(args.variations === undefined ? {} : { variations: args.variations }),
      variables: args.inputs ?? {},
      workflowId: workflowKey,
    },
    args[MCP_ORGANIZATION_ARGUMENT],
  );
}
