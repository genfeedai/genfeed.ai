import {
  WORKFLOW_FOR_EACH_ACTION_ID,
  WORKFLOW_RUN_CHILD_ACTION_ID,
} from '@api/collections/workflows/system-workflow-for-each.util';
import {
  GENFEED_ACTION_NODE_TYPE,
  getActionDefinition,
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

export interface WorkflowPublishingAssessment {
  /** Changes whenever a step, its settings, a connection or a child changes. */
  fingerprint: string;
  /**
   * A step posts or sends outside the workspace, or what the workflow runs
   * cannot be determined from its saved graph.
   */
  isPublishing: boolean;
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

/**
 * Decides from the saved graph whether running a workflow can publish, reading
 * each step's outbound class and following child workflows.
 */
export const assessWorkflowPublishing = traced(
  'assessWorkflowPublishing',
  async (
    graph: PublishingGraph,
    resolveChild: ChildWorkflowResolver,
  ): Promise<WorkflowPublishingAssessment> => {
    const graphs: unknown[] = [];
    const visited = new Set<string>();
    let isPublishing = false;

    const visit = async (current: PublishingGraph): Promise<void> => {
      const nodes = (current.nodes ?? []).map(readRecord);
      const edges = (current.edges ?? []).map(readRecord);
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

        const data = readRecord(node.data);
        const config = readRecord(data.config);
        const actionId =
          type === GENFEED_ACTION_NODE_TYPE
            ? readString(config.actionId)
            : getWorkflowActionIdForNodeType(type);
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
          isPublishing = true;
          continue;
        }
        if (!CHILD_RUNNING_ACTION_IDS.has(actionId)) {
          if (getActionDefinition(actionId)?.isOutbound !== false) {
            isPublishing = true;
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
        if (child) await visit(child);
        else isPublishing = true;
      }
    };

    await visit(graph);
    return { fingerprint: sha256Hex(stableStringify(graphs)), isPublishing };
  },
);
