import type {
  WorkflowEdge,
  WorkflowInputVariable,
  WorkflowVisualNode,
} from '@api/collections/workflows/schemas/workflow.schema';
import {
  WORKFLOW_FOR_EACH_ACTION_ID,
  WORKFLOW_RUN_CHILD_ACTION_ID,
} from '@api/collections/workflows/system-workflow-for-each.util';
import { isMissingInputValue } from '@api/collections/workflows/utils/workflow-brand-input.util';
import { isWorkflowInputNodeType } from '@api/collections/workflows/workflow-node-predicates';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import { readRecord, readString } from '@genfeedai/utils/data/extract.util';
import { BadRequestException } from '@nestjs/common';

/**
 * Ready-made workflows that a story workflow starts for each scene or line.
 * They make paid media, so a customer's run carries their steps itself: each is
 * then priced, funded, awaited and refunded like any other step of the run.
 */
export const STORY_INNER_WORKFLOWS: ReadonlySet<string> = new Set([
  'story-film-illustration',
  'story-film-motion',
  'story-film-speech',
]);

/** 24 scenes, and the letter that may follow their lines. */
const MAX_INNER_RUNS = 25;
const COLLECT_OUTPUT_ACTION_ID = 'workflow.collect-output';
const STEP_SEPARATOR = '__';

interface WorkflowGraph {
  brandId?: string | null;
  edges?: WorkflowEdge[];
  inputVariables?: WorkflowInputVariable[];
  nodes?: WorkflowVisualNode[];
}

/** Where an inner workflow reads an input: known now, or made by a step. */
type InputSource =
  | { value: unknown }
  | { handle: string | undefined; stepId: string };

interface InnerRun {
  inputs: Record<string, InputSource | undefined>;
  /** Prefix of its step ids; the output step may take another id. */
  prefix: string;
  label: string;
  /** The scene or line this run is for, when the step runs once per entry. */
  item?: unknown;
}

function readStart(
  node: WorkflowVisualNode,
): { actionId: string; parameters: Record<string, unknown> } | undefined {
  const config = readRecord(node.data?.config);
  const actionId = readString(config.actionId);
  const parameters = readRecord(config.parameters);
  const isStart =
    actionId === WORKFLOW_FOR_EACH_ACTION_ID ||
    actionId === WORKFLOW_RUN_CHILD_ACTION_ID;
  return isStart &&
    !parameters.childWorkflowVersionId &&
    STORY_INNER_WORKFLOWS.has(readString(parameters.childWorkflowId) ?? '')
    ? { actionId, parameters }
    : undefined;
}

/** Whether this saved step becomes the steps of an inner workflow in a run. */
export function startsInnerSteps(node: WorkflowVisualNode): boolean {
  return readStart(node) !== undefined;
}

function isInnerStepOf(stepId: string, startId: string): boolean {
  return stepId.startsWith(`${startId}${STEP_SEPARATOR}`);
}

/**
 * What the inner steps of this step cost together: nothing when none is
 * charged, and unknown as soon as one of them, or the quote itself, is.
 */
export function sumInnerStepCredits(
  startId: string,
  credits: ReadonlyMap<string, number | null> | undefined,
): number | null {
  if (!credits) return null;
  return [...credits]
    .filter(([stepId]) => stepId === startId || isInnerStepOf(stepId, startId))
    .reduce<number | null>(
      (sum, [, value]) => (sum === null || value === null ? null : sum + value),
      0,
    );
}

function pick(source: InputSource, key: string): InputSource | undefined {
  if (!('value' in source)) {
    return source.handle === undefined
      ? { handle: key, stepId: source.stepId }
      : undefined;
  }
  const record = readRecord(source.value);
  return Object.hasOwn(record, key) ? { value: record[key] } : undefined;
}

/** Reads what reaches a step the way the engine does, before anything runs. */
class RunSources {
  constructor(
    private readonly graph: WorkflowGraph,
    private readonly inputValues: Record<string, unknown>,
  ) {}

  /** What each edge into this step delivers, by the input it is wired to. */
  readInputs(stepId: string): Map<string, InputSource> {
    const sources = new Map<string, InputSource>();
    for (const edge of this.graph.edges ?? []) {
      if (edge.target !== stepId) continue;
      const source = this.readEdge(edge);
      if (source) sources.set(edge.targetHandle ?? edge.source, source);
    }
    return sources;
  }

  private readEdge(edge: WorkflowEdge): InputSource | undefined {
    const node = this.graph.nodes?.find(({ id }) => id === edge.source);
    if (!node) return undefined;
    const config = readRecord(node.data?.config);
    if (isWorkflowInputNodeType(node.type)) {
      const value = this.readRunInput(
        readString(config.inputName) ?? node.id,
        config.defaultValue,
      );
      if (value === undefined) return undefined;
      return edge.sourceHandle ? pick({ value }, edge.sourceHandle) : { value };
    }
    if (config.actionId === COLLECT_OUTPUT_ACTION_ID) {
      const inputs = [...this.readInputs(node.id)];
      // Only values known now can be gathered before the run.
      if (inputs.every(([, source]) => 'value' in source)) {
        const value = Object.fromEntries(
          inputs.map(([key, source]) => [
            key,
            'value' in source ? source.value : undefined,
          ]),
        );
        return edge.sourceHandle
          ? pick({ value }, edge.sourceHandle)
          : { value };
      }
    }
    return { handle: edge.sourceHandle ?? undefined, stepId: node.id };
  }

  readRunInput(name: string, fallback?: unknown): unknown {
    const given = Object.hasOwn(this.inputValues, name)
      ? this.inputValues[name]
      : undefined;
    return (
      given ??
      fallback ??
      this.graph.inputVariables?.find(({ key }) => key === name)?.defaultValue
    );
  }
}

function readInnerWorkflow(id: string) {
  const workflow = WORKFLOW_CATALOG_DATA.find(({ key }) => key === id);
  if (!workflow) throw new Error(`Inner workflow ${id} is unavailable`);
  const outputs = workflow.nodes.filter(
    ({ data }) => data.config?.actionId === COLLECT_OUTPUT_ACTION_ID,
  );
  if (outputs.length !== 1)
    throw new Error(`Inner workflow ${id} needs exactly one output step`);
  return { ...workflow, outputStepId: outputs[0].id };
}

/** The steps of one inner run, wired to what its inputs are. */
function buildInnerSteps(
  workflow: ReturnType<typeof readInnerWorkflow>,
  { inputs, label, prefix }: InnerRun,
  outputStepId: string,
): { edges: WorkflowEdge[]; nodes: WorkflowVisualNode[] } {
  const stepId = (id: string) =>
    id === workflow.outputStepId
      ? outputStepId
      : `${prefix}${STEP_SEPARATOR}${id}`;
  const readInput = (name: string): InputSource | undefined => {
    const variable = workflow.inputVariables?.find(({ key }) => key === name);
    const source = inputs[name];
    const isEmpty =
      !source || ('value' in source && isMissingInputValue(source.value));
    if (!isEmpty) return source;
    if (variable?.defaultValue !== undefined)
      return { value: variable.defaultValue };
    if (variable?.required)
      throw new BadRequestException(
        name === 'brandId'
          ? 'Choose a brand to run this workflow.'
          : `${label} needs a value for "${name}".`,
      );
    return undefined;
  };

  const nodes: WorkflowVisualNode[] = [];
  const edges: WorkflowEdge[] = [];
  /** Input steps that hand on another step's result instead of a value. */
  const forwarded = new Map<string, { handle?: string; stepId: string }>();
  const dropped = new Set<string>();

  for (const node of workflow.nodes) {
    const id = stepId(node.id);
    const config = readRecord(node.data.config);
    const step = {
      ...node,
      id,
      data: { ...node.data, label: `${label}: ${node.data.label ?? node.id}` },
    };
    if (isWorkflowInputNodeType(node.type)) {
      const source = readInput(readString(config.inputName) ?? node.id);
      if (!source) {
        dropped.add(node.id);
      } else if ('value' in source) {
        nodes.push({
          ...step,
          data: {
            ...step.data,
            config: { ...config, defaultValue: source.value, inputName: id },
          },
        } as WorkflowVisualNode);
      } else {
        forwarded.set(node.id, source);
      }
      continue;
    }
    const { inputVariableKeys = [], ...data } = step.data;
    const parameters = { ...readRecord(config.parameters) };
    for (const key of inputVariableKeys) {
      const source = readInput(key);
      if (!source) continue;
      if (!('value' in source))
        throw new BadRequestException(
          `${label} must know "${key}" before it starts.`,
        );
      parameters[key] = source.value;
    }
    nodes.push({
      ...step,
      data: { ...data, config: { ...config, parameters } },
    } as WorkflowVisualNode);
  }

  for (const [index, edge] of (workflow.edges ?? []).entries()) {
    if (dropped.has(edge.source)) continue;
    const source = forwarded.get(edge.source);
    if (source?.handle && edge.sourceHandle)
      throw new BadRequestException(
        `${label} cannot read "${edge.sourceHandle}" from another step.`,
      );
    const sourceHandle = source?.handle ?? edge.sourceHandle;
    edges.push({
      ...edge,
      id: `${prefix}${STEP_SEPARATOR}edge-${index}`,
      source: source?.stepId ?? stepId(edge.source),
      ...(sourceHandle ? { sourceHandle } : {}),
      target: stepId(edge.target),
    });
  }
  return { edges, nodes };
}

/** A list as it is, or the scenes of a whole story as its writer returns it. */
function readList(value: unknown): unknown[] | undefined {
  const list = Array.isArray(value) ? value : readRecord(value).scenes;
  return Array.isArray(list) ? list : undefined;
}

/** One field of every entry of another input, named as `scenes.narration`. */
function readFallbackItems(
  path: unknown,
  sources: RunSources,
): InputSource | undefined {
  const [name, field] = readString(path)?.split('.') ?? [];
  const list = name && field ? readList(sources.readRunInput(name)) : undefined;
  return list && { value: list.map((entry) => readRecord(entry)[field]) };
}

/**
 * The output step also hands on the entry it was made for, so a drawn scene
 * keeps its narration and directions and can go straight into the next workflow.
 */
function withItemFields(
  steps: WorkflowVisualNode[],
  outputStepId: string,
  item: unknown,
): WorkflowVisualNode[] {
  return steps.map((step) =>
    step.id === outputStepId
      ? {
          ...step,
          data: {
            ...step.data,
            config: { ...step.data.config, parameters: readRecord(item) },
          },
        }
      : step,
  );
}

/** The inputs of every inner run this step starts, or none while it lacks one. */
function readInnerRuns(
  node: WorkflowVisualNode,
  start: NonNullable<ReturnType<typeof readStart>>,
  sources: RunSources,
  brandId: unknown,
): InnerRun[] | undefined {
  const label = node.data?.label || node.id;
  const wired = sources.readInputs(node.id);
  const brand = { brandId: { value: brandId } };
  const withBrand = (inputs: InnerRun['inputs']): InnerRun['inputs'] =>
    inputs.brandId &&
    !('value' in inputs.brandId && isMissingInputValue(inputs.brandId.value))
      ? inputs
      : { ...inputs, ...brand };

  if (start.actionId === WORKFLOW_RUN_CHILD_ACTION_ID) {
    return [
      {
        inputs: withBrand(Object.fromEntries(wired)),
        label,
        prefix: node.id,
      },
    ];
  }

  const given = wired.get('items');
  const items =
    given && !('value' in given && isMissingInputValue(given.value))
      ? given
      : readFallbackItems(start.parameters.itemsFallback, sources);
  // A required input that was left out is named by the run itself.
  if (!items) return undefined;
  const list = 'value' in items ? readList(items.value) : undefined;
  if (!list || list.length === 0 || list.length > MAX_INNER_RUNS)
    throw new BadRequestException(
      `${label} needs a list of 1 to ${MAX_INNER_RUNS} entries before it starts.`,
    );
  const base = wired.get('baseInput');
  const shared =
    base && 'value' in base
      ? Object.fromEntries(
          Object.entries(readRecord(base.value)).map(([key, value]) => [
            key,
            { value },
          ]),
        )
      : {};
  if (base && !('value' in base))
    throw new BadRequestException(
      `${label} must know its settings before it starts.`,
    );
  const itemKey = readString(start.parameters.itemInputKey) ?? 'item';
  return list.map((value, index) => ({
    item: value,
    inputs: withBrand({ ...shared, [itemKey]: { value } }),
    label: `${label} ${index + 1}`,
    prefix: `${node.id}${STEP_SEPARATOR}${index + 1}`,
  }));
}

/**
 * Replaces every step that starts an inner story workflow with the steps of
 * that workflow, once per scene or line. The step itself stays, and gathers the
 * results in order. The same saved version and inputs always give the same
 * steps, so a run that waited for a provider or a review goes on where it was.
 */
export function withInnerWorkflowSteps<T extends WorkflowGraph>(
  document: T,
  inputValues: Record<string, unknown>,
): T {
  if (!document.nodes?.some(startsInnerSteps)) return document;
  const sources = new RunSources(document, inputValues);
  const brandId = [inputValues.brandId, document.brandId].find(
    (value) => !isMissingInputValue(value),
  );
  const nodes: WorkflowVisualNode[] = [];
  const edges: WorkflowEdge[] = [];
  const expanded = new Set<string>();

  for (const node of document.nodes) {
    const start = readStart(node);
    const runs = start && readInnerRuns(node, start, sources, brandId);
    if (!start || !runs) {
      nodes.push(node);
      continue;
    }
    expanded.add(node.id);
    const workflow = readInnerWorkflow(
      String(start.parameters.childWorkflowId),
    );
    const isEach = start.actionId === WORKFLOW_FOR_EACH_ACTION_ID;
    for (const run of runs) {
      const outputStepId = isEach
        ? `${run.prefix}${STEP_SEPARATOR}${workflow.outputStepId}`
        : node.id;
      const steps = buildInnerSteps(workflow, run, outputStepId);
      nodes.push(...withItemFields(steps.nodes, outputStepId, run.item));
      edges.push(...steps.edges);
      if (isEach)
        edges.push({
          id: `${outputStepId}${STEP_SEPARATOR}result`,
          source: outputStepId,
          target: node.id,
          targetHandle: 'results',
        });
    }
    if (isEach)
      nodes.push({
        ...node,
        data: {
          ...node.data,
          config: { actionId: COLLECT_OUTPUT_ACTION_ID, parameters: {} },
        },
      });
  }

  return {
    ...document,
    edges: [
      ...(document.edges ?? []).filter(({ target }) => !expanded.has(target)),
      ...edges,
    ],
    nodes,
  };
}

/** A chosen step that starts an inner workflow is chosen with all its steps. */
export function withInnerStepIds(
  document: WorkflowGraph,
  inputValues: Record<string, unknown>,
  stepIds: readonly string[],
): string[] {
  const starts = (document.nodes ?? []).filter(
    (node) => stepIds.includes(node.id) && startsInnerSteps(node),
  );
  if (starts.length === 0) return [...stepIds];
  const inner = (
    withInnerWorkflowSteps(document, inputValues).nodes ?? []
  ).filter(
    (step) =>
      !isWorkflowInputNodeType(step.type) &&
      starts.some(({ id }) => isInnerStepOf(step.id, id)),
  );
  return [...stepIds, ...inner.map(({ id }) => id)];
}
