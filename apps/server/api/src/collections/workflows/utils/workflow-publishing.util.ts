import {
  WORKFLOW_FOR_EACH_ACTION_ID,
  WORKFLOW_RUN_CHILD_ACTION_ID,
} from '@api/collections/workflows/system-workflow-for-each.util';
import {
  GENFEED_ACTION_NODE_TYPE,
  getActionDefinition,
  isDestructiveWorkflowStep,
  isOpenWorldWorkflowStep,
  type McpWorkflowEffect,
} from '@genfeedai/actions';
import { readRecord, readString } from '@genfeedai/utils/data/extract.util';
import { isEngineNativeNodeType } from '@genfeedai/workflows/engine';
import { getWorkflowActionIdForNodeType } from '@genfeedai/workflows/nodes';
import { traced } from '@libs/tracing/traced';
import { sha256Hex, stableStringify } from '@libs/utils/canonical-hash.util';

export interface PublishingGraph {
  brandId?: string | null;
  edges?: readonly unknown[] | null;
  inputVariables?: readonly unknown[] | null;
  nodes?: readonly unknown[] | null;
}

export type ChildWorkflowResolver = (
  workflowId: string,
  workflowVersionId: string | undefined,
) => Promise<PublishingGraph | undefined>;

/** The run being asked about; without it the graph is judged as saved. */
export interface PublishingRun {
  inputValues?: Record<string, unknown>;
  /** Set for a partial run, which executes only these steps. */
  selectedNodeIds?: readonly string[];
}

/** One platform a publish step names, and the brand it posts as when known. */
export interface PublishingDestination {
  brandId: string | null;
  platform: string;
}

export interface WorkflowPublishingAssessment {
  /**
   * Every step that posts or sends is a publish step whose platforms are
   * readable, so `destinations` is the whole list.
   */
  areDestinationsKnown: boolean;
  destinations: PublishingDestination[];
  /** Changes whenever a step, its settings, a connection or a child changes. */
  fingerprint: string;
  /**
   * A step posts or sends outside the workspace, or what the workflow runs
   * cannot be determined from its saved graph.
   */
  isPublishing: boolean;
  /**
   * What some step does cannot be read from the graph, so `isPublishing` is
   * the safe answer and not a finding.
   */
  isUndetermined: boolean;
  /** A step can change what exists, or what it does cannot be read. */
  isDestructive: boolean;
  /** A step reaches past the workspace, or what it does cannot be read. */
  isOpenWorld: boolean;
}

/** What a run does outside the workspace; `unknown` when a step or child cannot be read. */
export function workflowEffectOf({
  isPublishing,
  isUndetermined,
}: Pick<
  WorkflowPublishingAssessment,
  'isPublishing' | 'isUndetermined'
>): McpWorkflowEffect {
  if (isUndetermined) return 'unknown';
  return isPublishing ? 'external' : 'internal';
}

/** Actions whose own effect is whatever the child workflow they start does. */
const CHILD_RUNNING_ACTION_IDS: ReadonlySet<string> = new Set([
  WORKFLOW_FOR_EACH_ACTION_ID,
  WORKFLOW_RUN_CHILD_ACTION_ID,
]);

/** Settings that decide what a step runs; wired at run time they are unknown. */
const TARGET_KEYS = [
  'actionId',
  'childWorkflowId',
  'childWorkflowVersionId',
] as const;

const PUBLISH_ACTION_ID = 'publish';
const BRAND_CONTEXT_ACTION_ID = 'brandContext';
const WORKFLOW_INPUT_NODE_TYPE = 'workflowInput';

interface GraphView {
  brandId: string | null;
  edges: Record<string, unknown>[];
  nodes: Record<string, unknown>[];
  /** Undefined for a child workflow, whose inputs its parent builds per run. */
  values: Record<string, unknown> | undefined;
}

function readActionId(node: Record<string, unknown>): string | undefined {
  const type = readString(node.type) ?? '';
  return type === GENFEED_ACTION_NODE_TYPE
    ? readString(readRecord(readRecord(node.data).config).actionId)
    : getWorkflowActionIdForNodeType(type);
}

/** A step's settings as a run sees them: saved values, then the run's inputs. */
function readStepSettings(
  node: Record<string, unknown>,
  values: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const data = readRecord(node.data);
  const config = readRecord(data.config);
  const settings: Record<string, unknown> = {
    ...readRecord(config.parameters),
    ...readRecord(config.payload),
    ...config,
  };
  const inputKeys = Array.isArray(data.inputVariableKeys)
    ? data.inputVariableKeys
    : [];
  for (const key of inputKeys) {
    if (typeof key !== 'string') continue;
    if (!values) delete settings[key];
    else if (values[key] !== undefined) settings[key] = values[key];
  }
  return settings;
}

/** The model a step uses: undefined by default, null when only the run can tell. */
function readStepModel(
  node: Record<string, unknown>,
  values: Record<string, unknown> | undefined,
): unknown {
  const inputKeys = readRecord(node.data).inputVariableKeys;
  if (!values && Array.isArray(inputKeys) && inputKeys.includes('model'))
    return null;
  return readStepSettings(node, values).model;
}

/** The brand a publish step posts as, or null when only the run can tell. */
function readPublishBrandId(
  node: Record<string, unknown>,
  view: GraphView,
): string | null {
  const brandEdge = view.edges.find(
    (edge) => edge.target === node.id && edge.targetHandle === 'brand',
  );
  if (!brandEdge) {
    const settings = readStepSettings(node, view.values);
    return (
      readString(settings.brand) ??
      readString(readRecord(settings.brand).brandId) ??
      readString(settings.brandId) ??
      null
    );
  }
  const source = view.nodes.find((item) => item.id === brandEdge.source);
  if (!source) return null;
  const settings = readStepSettings(source, view.values);
  if (source.type === WORKFLOW_INPUT_NODE_TYPE) {
    const name = readString(settings.inputName) ?? readString(source.id) ?? '';
    return (
      readString(view.values?.[name]) ??
      readString(settings.defaultValue) ??
      null
    );
  }
  if (readActionId(source) !== BRAND_CONTEXT_ACTION_ID) return null;
  // A brand step without its own brand reads the workflow's.
  return readString(settings.brandId) ?? view.brandId;
}

/** The platforms a publish step names; empty when only the run can tell. */
function readPublishDestinations(
  node: Record<string, unknown>,
  view: GraphView,
): PublishingDestination[] {
  const isWired = view.edges.some(
    (edge) => edge.target === node.id && edge.targetHandle === 'platforms',
  );
  const platforms = readStepSettings(node, view.values).platforms;
  if (isWired || !Array.isArray(platforms)) return [];
  if (!platforms.every((item) => typeof item === 'string' && item.trim())) {
    return [];
  }
  const brandId = readPublishBrandId(node, view);
  return platforms.map((platform: string) => ({
    brandId,
    platform: platform.trim().toLowerCase(),
  }));
}

function readRunValues(
  graph: PublishingGraph,
  run: PublishingRun,
): Record<string, unknown> {
  const defaults = (graph.inputVariables ?? [])
    .map(readRecord)
    .filter((variable) => variable.defaultValue !== undefined)
    .map((variable) => [String(variable.key), variable.defaultValue]);
  return { ...Object.fromEntries(defaults), ...run.inputValues };
}

/**
 * Decides from the saved graph whether running a workflow can publish, reading
 * each step's outbound class and following child workflows.
 */
export const assessWorkflowPublishing = traced(
  'assessWorkflowPublishing',
  async (
    graph: PublishingGraph,
    resolveChild: ChildWorkflowResolver,
    run: PublishingRun = {},
  ): Promise<WorkflowPublishingAssessment> => {
    const graphs: unknown[] = [];
    const visited = new Set<string>();
    const destinations = new Map<string, PublishingDestination>();
    let areDestinationsKnown = true;
    let isPublishing = false;
    let isUndetermined = false;
    let isDestructive = false;
    let isOpenWorld = false;

    /** A step that sends somewhere the graph does not say. */
    const markUnknownSend = (): void => {
      isPublishing = true;
      isDestructive = true;
      isOpenWorld = true;
      areDestinationsKnown = false;
    };

    const visit = async (
      current: PublishingGraph,
      values: Record<string, unknown> | undefined,
      selectedNodeIds?: ReadonlySet<string>,
    ): Promise<void> => {
      const nodes = (current.nodes ?? []).map(readRecord);
      const edges = (current.edges ?? []).map(readRecord);
      const view: GraphView = {
        brandId: current.brandId ?? null,
        edges,
        nodes,
        values,
      };
      graphs.push({
        brandId: current.brandId ?? null,
        edges: edges.map(({ source, sourceHandle, target, targetHandle }) => ({
          source,
          sourceHandle,
          target,
          targetHandle,
        })),
        inputVariables: current.inputVariables ?? [],
        // Where a step sits on the canvas changes nothing it does.
        nodes: nodes.map(({ data, id, type }) => ({ data, id, type })),
      });

      for (const node of nodes) {
        const type = readString(node.type) ?? '';
        // Triggers, inputs, conditions, delays and review gates send nothing.
        if (isEngineNativeNodeType(type)) continue;
        if (selectedNodeIds && !selectedNodeIds.has(String(node.id))) continue;

        const data = readRecord(node.data);
        const config = readRecord(data.config);
        const actionId = readActionId(node);
        const isWiredAtRunTime =
          TARGET_KEYS.some(
            (key) =>
              Array.isArray(data.inputVariableKeys) &&
              data.inputVariableKeys.includes(key),
          ) ||
          edges.some(
            (edge) =>
              edge.target === node.id &&
              TARGET_KEYS.some((key) => edge.targetHandle === key),
          );
        if (!actionId || isWiredAtRunTime) {
          isUndetermined = true;
          markUnknownSend();
          continue;
        }
        if (!CHILD_RUNNING_ACTION_IDS.has(actionId)) {
          if (isDestructiveWorkflowStep(actionId)) isDestructive = true;
          if (isOpenWorldWorkflowStep(actionId, readStepModel(node, values)))
            isOpenWorld = true;
          const isOutbound = getActionDefinition(actionId)?.isOutbound;
          if (isOutbound === false) continue;
          if (isOutbound === undefined) isUndetermined = true;
          const named =
            actionId === PUBLISH_ACTION_ID
              ? readPublishDestinations(node, view)
              : [];
          if (named.length === 0) markUnknownSend();
          else isPublishing = true;
          for (const destination of named) {
            destinations.set(
              `${destination.brandId ?? ''}:${destination.platform}`,
              destination,
            );
          }
          continue;
        }

        const input = {
          ...readRecord(config.parameters),
          ...readRecord(config.payload),
          ...config,
        };
        const childId = readString(input.childWorkflowId);
        const versionId = readString(input.childWorkflowVersionId);
        const key = `${childId}@${versionId ?? ''}`;
        if (childId && visited.has(key)) continue;
        visited.add(key);
        const child = childId
          ? await resolveChild(childId, versionId)
          : undefined;
        if (child) await visit(child, undefined);
        else {
          isUndetermined = true;
          markUnknownSend();
        }
      }
    };

    await visit(
      graph,
      readRunValues(graph, run),
      run.selectedNodeIds ? new Set(run.selectedNodeIds) : undefined,
    );
    return {
      areDestinationsKnown,
      destinations: [...destinations.values()],
      fingerprint: sha256Hex(stableStringify(graphs)),
      isDestructive,
      isOpenWorld,
      isPublishing,
      isUndetermined,
    };
  },
);
