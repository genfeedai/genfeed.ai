import { actionNode } from '@api/collections/workflows/services/workflow-definition-nodes';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';

export const REVIEW_GATE_TIMEOUT_ACTION_IDS = {
  DISCOVER: 'review-gate.timeout.discover',
  RESOLVE: 'review-gate.timeout.resolve',
} as const;

const REVIEW_GATE_TIMEOUT_WORKFLOW_IDS = {
  RESOLVE: 'review-gate.timeout.resolve',
  SWEEP: 'review-gate.timeout.sweep',
} as const;

export function buildReviewGateTimeoutSweepDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: REVIEW_GATE_TIMEOUT_WORKFLOW_IDS.SWEEP,
    definition: {
      edges: [
        {
          id: 'discover-resolve',
          source: 'discover',
          sourceHandle: 'items',
          target: 'resolve',
          targetHandle: 'items',
        },
        {
          id: 'discover-next-page',
          source: 'discover',
          sourceHandle: 'continuations',
          target: 'sweep-next-page',
          targetHandle: 'items',
        },
      ],
      inputVariables: [
        {
          key: 'request',
          label: 'Sweep request',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        actionNode(REVIEW_GATE_TIMEOUT_ACTION_IDS.DISCOVER, 'discover', 0, [
          'request',
        ]),
        actionNode('workflow.for-each-tenant', 'resolve', 180, [], {
          childWorkflowId: REVIEW_GATE_TIMEOUT_WORKFLOW_IDS.RESOLVE,
          failureMode: 'collect',
          itemInputKey: 'request',
          maxConcurrency: 5,
          mode: 'await',
        }),
        actionNode('workflow.for-each', 'sweep-next-page', 360, [], {
          childWorkflowId: REVIEW_GATE_TIMEOUT_WORKFLOW_IDS.SWEEP,
          itemInputKey: 'request',
          mode: 'scheduled',
        }),
      ],
    },
    description:
      'Discovers a page of expired review gates, resolves each in a child workflow, and queues the next page.',
    label: 'Review Gate Timeout Sweep',
    resultNodeId: 'resolve',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 2,
  };
}

export function buildReviewGateTimeoutResolveDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: REVIEW_GATE_TIMEOUT_WORKFLOW_IDS.RESOLVE,
    definition: {
      edges: [],
      inputVariables: [
        { key: 'request', label: 'Review gate', required: true, type: 'json' },
      ],
      nodes: [
        actionNode(REVIEW_GATE_TIMEOUT_ACTION_IDS.RESOLVE, 'resolve', 0, [
          'request',
        ]),
      ],
    },
    description:
      'Resolves one expired review gate using its configured timeout policy.',
    label: 'Resolve Review Gate Timeout',
    resultNodeId: 'resolve',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 1,
  };
}
