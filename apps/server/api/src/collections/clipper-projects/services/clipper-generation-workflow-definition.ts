import type {
  WorkflowEdge,
  WorkflowVisualNode,
} from '@api/collections/workflows/schemas/workflow.schema';
import { conditionNode as buildConditionNode } from '@api/collections/workflows/services/workflow-definition-nodes';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { createGenfeedActionNode } from '@genfeedai/actions';

export const CLIPPER_GENERATION_WORKFLOW_ID = 'clipper.generation';
export const CLIPPER_GENERATION_CHILD_WORKFLOW_ID = 'clipper.generation.one';
export const CLIPPER_GENERATE_CLIP_NODE_ID = 'generate-clip';
/** Part of the stored step error only when no provider job was started. */
export const CLIP_NOT_DISPATCHED = 'failed before dispatch';
export const CLIPPER_GENERATION_PLAN_ACTION_ID = 'clipper.generation.plan';
export const CLIPPER_HOOK_REVIEW_NODE_ID = 'review-hook';

function forEachNode(id: string, positionY: number): WorkflowVisualNode {
  return createGenfeedActionNode({
    actionId: 'workflow.for-each',
    id,
    parameters: {
      childWorkflowId: CLIPPER_GENERATION_CHILD_WORKFLOW_ID,
      itemInputKey: 'originalIndex',
      maxConcurrency: id === 'generate-hook' ? 1 : 3,
      mode: 'await',
    },
    position: { x: 0, y: positionY },
  });
}

const HOOK_REVIEW_CONDITION_NODE_ID = 'hook-review-required';

/**
 * The hook gate shared by the clip generation and clip factory workflows:
 * `generate-hook` feeds an optional review before `generate-remaining` runs.
 * The condition sits at `conditionY` and the review gate 160px below it.
 *
 * The review's only input is the condition's `true` branch. A second edge into
 * it, such as one from `generate-hook`, keeps it reachable on `false` and
 * parks a run without a hook on an empty review.
 */
export function buildClipperHookGate(conditionY: number): {
  edges: WorkflowEdge[];
  nodes: WorkflowVisualNode[];
} {
  const conditionNode = buildConditionNode(
    HOOK_REVIEW_CONDITION_NODE_ID,
    'Hook review required?',
    'hookReviewRequired',
    conditionY,
  );
  const reviewNode: WorkflowVisualNode = {
    data: {
      config: {
        autoApproveIfNoResponse: false,
        timeoutHours: 24,
      },
      label: 'Review Hook Clip',
    },
    id: CLIPPER_HOOK_REVIEW_NODE_ID,
    position: { x: 0, y: conditionY + 160 },
    type: 'reviewGate',
  };
  const edges: WorkflowEdge[] = [
    {
      id: 'plan-hook-items',
      source: 'plan-generation',
      sourceHandle: 'hookItems',
      target: 'generate-hook',
      targetHandle: 'items',
    },
    {
      id: 'plan-hook-base-input',
      source: 'plan-generation',
      sourceHandle: 'baseInput',
      target: 'generate-hook',
      targetHandle: 'baseInput',
    },
    {
      id: 'plan-to-condition',
      source: 'plan-generation',
      target: conditionNode.id,
      targetHandle: 'value',
    },
    {
      id: 'hook-to-condition',
      source: 'generate-hook',
      target: conditionNode.id,
      targetHandle: 'hookDispatch',
    },
    {
      id: 'condition-to-review',
      source: conditionNode.id,
      sourceHandle: 'true',
      target: reviewNode.id,
      targetHandle: 'condition',
    },
    {
      id: 'condition-to-remaining',
      source: conditionNode.id,
      sourceHandle: 'false',
      target: 'generate-remaining',
      targetHandle: 'previous',
    },
    {
      id: 'review-to-remaining',
      source: reviewNode.id,
      target: 'generate-remaining',
      targetHandle: 'previous',
    },
    {
      id: 'plan-remaining-items',
      source: 'plan-generation',
      sourceHandle: 'remainingItems',
      target: 'generate-remaining',
      targetHandle: 'items',
    },
    {
      id: 'plan-remaining-base-input',
      source: 'plan-generation',
      sourceHandle: 'baseInput',
      target: 'generate-remaining',
      targetHandle: 'baseInput',
    },
  ];
  return { edges, nodes: [conditionNode, reviewNode] };
}

export function buildClipperGenerationWorkflowDefinition(): SystemWorkflowGraphDefinition {
  const gate = buildClipperHookGate(320);

  return {
    canonicalId: CLIPPER_GENERATION_WORKFLOW_ID,
    organizationModule: 'clipper',
    definition: {
      edges: gate.edges,
      inputVariables: [
        {
          key: 'request',
          label: 'Clip generation request',
          required: true,
          type: 'json',
        },
        {
          key: 'reviewContext',
          label: 'Hook review context',
          required: false,
          type: 'json',
        },
      ],
      nodes: [
        createGenfeedActionNode({
          actionId: CLIPPER_GENERATION_PLAN_ACTION_ID,
          id: 'plan-generation',
          inputVariableKeys: ['request', 'reviewContext'],
          position: { x: 0, y: 0 },
        }),
        forEachNode('generate-hook', 160),
        ...gate.nodes,
        forEachNode('generate-remaining', 640),
      ],
    },
    description:
      'Plans clip generation, gates the hook when required, and runs one immutable child workflow per highlight.',
    label: 'Clip Generation',
    resultNodeId: 'generate-remaining',
    retention: SystemWorkflowRetention.KEPT,
    version: 1,
  };
}
