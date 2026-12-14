import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { createGenfeedActionNode } from '@genfeedai/actions';

export const LISTENING_TOPIC_COLLECTION_ACTION_IDS = {
  DISCOVER: 'listening-topic.collection.discover',
  RUN: 'listening-topic.collection.run',
} as const;

export const LISTENING_TOPIC_COLLECTION_WORKFLOW_ID =
  'listening-topic.collection';

const LISTENING_TOPIC_COLLECTION_ITEM_WORKFLOW_ID =
  'listening-topic.collection.item';

/**
 * Cross-tenant sweep: finds the listening sources due for a read once, then
 * reads each topic through a per-tenant child workflow. Same shape as the
 * own-account resync sweep.
 */
export function buildListeningTopicCollectionSweepWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: LISTENING_TOPIC_COLLECTION_WORKFLOW_ID,
    definition: {
      edges: [
        {
          id: 'discover-topics',
          source: 'discover-topics',
          sourceHandle: 'items',
          target: 'collect-topics',
          targetHandle: 'items',
        },
      ],
      inputVariables: [],
      nodes: [
        createGenfeedActionNode({
          actionId: LISTENING_TOPIC_COLLECTION_ACTION_IDS.DISCOVER,
          id: 'discover-topics',
        }),
        createGenfeedActionNode({
          actionId: 'workflow.for-each-tenant',
          id: 'collect-topics',
          parameters: {
            childWorkflowId: LISTENING_TOPIC_COLLECTION_ITEM_WORKFLOW_ID,
            failureMode: 'collect',
            itemInputKey: 'request',
            maxConcurrency: 3,
            mode: 'scheduled',
          },
        }),
      ],
    },
    description:
      'Discovers listening topics with sources due for a read and collects each through a tenant-scoped child workflow.',
    label: 'Listening Topic Collection Sweep',
    resultNodeId: 'collect-topics',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 1,
  };
}

export function buildListeningTopicCollectionItemWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: LISTENING_TOPIC_COLLECTION_ITEM_WORKFLOW_ID,
    organizationModule: 'analytics',
    definition: {
      edges: [],
      inputVariables: [
        {
          key: 'request',
          label: 'Collection request',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        createGenfeedActionNode({
          actionId: LISTENING_TOPIC_COLLECTION_ACTION_IDS.RUN,
          id: 'run-collection',
          inputVariableKeys: ['request'],
        }),
      ],
    },
    description:
      "Reads the newest posts of one listening topic's sources and stores those that match it.",
    label: 'Listening Topic Collection',
    resultNodeId: 'run-collection',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 1,
  };
}
