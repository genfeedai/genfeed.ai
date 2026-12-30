import { SOCIAL_INBOX_SYNC_WORKFLOW_IDS } from '@api/collections/social-inbox/services/social-inbox-sync-workflow-definition';
import { actionNode as node } from '@api/collections/workflows/services/workflow-definition-nodes';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';

export const YOUTUBE_MAINTENANCE_ACTION_IDS = {
  DISCOVER_CREDENTIALS: 'youtube.comments.discover-credentials',
  DISCOVER_POSTS: 'youtube.status.discover-posts',
  RECONCILE_STATUS: 'youtube.status.reconcile',
} as const;

const YOUTUBE_MAINTENANCE_WORKFLOW_IDS = {
  COMMENTS_SWEEP: 'youtube.comments.sweep',
  STATUS_RECONCILE: 'youtube.status.reconcile',
  STATUS_SWEEP: 'youtube.status.sweep',
} as const;

function sweep(
  canonicalId: string,
  childWorkflowId: string,
  discoverActionId: string,
  label: string,
): SystemWorkflowGraphDefinition {
  return {
    canonicalId,
    definition: {
      edges: [
        {
          id: 'discover-process',
          source: 'discover',
          sourceHandle: 'items',
          target: 'process',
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
        node(discoverActionId, 'discover', 0, ['request']),
        node('workflow.for-each-tenant', 'process', 180, [], {
          childWorkflowId,
          // One tenant's rejection (module gate, expired credential) must not
          // fail the whole hourly sweep for every other tenant.
          failureMode: 'collect',
          itemInputKey: 'request',
          maxConcurrency: 5,
          mode: 'await',
        }),
      ],
    },
    description: label,
    label,
    resultNodeId: 'process',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 1,
  };
}

function child(
  canonicalId: string,
  actionId: string,
  label: string,
): SystemWorkflowGraphDefinition {
  return {
    canonicalId,
    definition: {
      edges: [],
      inputVariables: [
        { key: 'request', label: 'Work item', required: true, type: 'json' },
      ],
      nodes: [node(actionId, 'execute', 0, ['request'])],
    },
    description: label,
    label,
    resultNodeId: 'execute',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 1,
  };
}

export function buildYoutubeCommentsSweepDefinition(): SystemWorkflowGraphDefinition {
  const base = sweep(
    YOUTUBE_MAINTENANCE_WORKFLOW_IDS.COMMENTS_SWEEP,
    SOCIAL_INBOX_SYNC_WORKFLOW_IDS.YOUTUBE_COMMENTS,
    YOUTUBE_MAINTENANCE_ACTION_IDS.DISCOVER_CREDENTIALS,
    'YouTube Comment Ingestion Sweep',
  );
  return {
    ...base,
    definition: {
      ...base.definition,
      edges: [
        ...base.definition.edges,
        {
          id: 'discover-next-page',
          source: 'discover',
          sourceHandle: 'continuations',
          target: 'sweep-next-page',
          targetHandle: 'items',
        },
      ],
      nodes: [
        ...base.definition.nodes,
        node('workflow.for-each', 'sweep-next-page', 360, [], {
          childWorkflowId: YOUTUBE_MAINTENANCE_WORKFLOW_IDS.COMMENTS_SWEEP,
          itemInputKey: 'request',
          mode: 'scheduled',
        }),
      ],
    },
    version: 2,
  };
}
export const buildYoutubeStatusSweepDefinition = () =>
  sweep(
    YOUTUBE_MAINTENANCE_WORKFLOW_IDS.STATUS_SWEEP,
    YOUTUBE_MAINTENANCE_WORKFLOW_IDS.STATUS_RECONCILE,
    YOUTUBE_MAINTENANCE_ACTION_IDS.DISCOVER_POSTS,
    'YouTube Status Sweep',
  );
export const buildYoutubeStatusReconcileDefinition = () =>
  child(
    YOUTUBE_MAINTENANCE_WORKFLOW_IDS.STATUS_RECONCILE,
    YOUTUBE_MAINTENANCE_ACTION_IDS.RECONCILE_STATUS,
    'Reconcile YouTube Status',
  );
