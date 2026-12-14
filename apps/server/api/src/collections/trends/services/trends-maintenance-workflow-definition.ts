import type {
  WorkflowEdge,
  WorkflowVisualNode,
} from '@api/collections/workflows/schemas/workflow.schema';
import { actionNode } from '@api/collections/workflows/services/workflow-definition-nodes';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';

export const TRENDS_MAINTENANCE_ACTION_IDS = {
  DISCOVER_SCOPED: 'trends.maintenance.discover-scoped',
  EXPIRE_HASHTAGS: 'trends.maintenance.expire-hashtags',
  EXPIRE_SOUNDS: 'trends.maintenance.expire-sounds',
  EXPIRE_TRENDS: 'trends.maintenance.expire-trends',
  EXPIRE_VIDEOS: 'trends.maintenance.expire-videos',
  FETCH_DATASET: 'trends.maintenance.fetch-dataset',
  FETCH_GLOBAL: 'trends.maintenance.fetch-global',
  FETCH_SOUNDS: 'trends.maintenance.fetch-sounds',
  FETCH_SCOPED: 'trends.maintenance.fetch-scoped',
  PRECOMPUTE_PREVIEW: 'trends.maintenance.precompute-preview',
} as const;

// The scoped and niche refreshes are queued by the same 00:15 tick as the global
// refresh and the */5 content-learning reconcile. Delaying them by a minute
// that is not a multiple of 5 and running fewer tenants at once keeps the
// transaction pool from being exhausted in that minute (#5961).
export const SCOPED_REFRESH_START_DELAY_MS = 7 * 60 * 1000;
export const SCOPED_REFRESH_MAX_CONCURRENCY = 2;
// Later than the scoped refresh, so that the two do not add up to twice the
// tenants at once on a day when both run.
export const NICHE_REFRESH_START_DELAY_MS = 14 * 60 * 1000;

export const TRENDS_MAINTENANCE_WORKFLOW_IDS = {
  DATASET_TASK: 'trends.maintenance.dataset-task',
  NICHE_REFRESH: 'trends.maintenance.niche-refresh',
  REFRESH: 'trends.maintenance.refresh',
  SCOPED_REFRESH: 'trends.maintenance.scoped-refresh',
  SCOPED_TASK: 'trends.maintenance.scoped-task',
} as const;

export type TrendDatasetTask = {
  dataset: 'hashtags' | 'videos';
  platform: string;
};

export type TrendsMaintenanceRequest = {
  requestedAt: string;
  source: string;
};

export type ScopedTrendRefreshTask = {
  brandId: string;
  /** `niche-videos` searches the brand's own keywords instead of native trends. */
  dataset?: 'niche-videos';
  organizationId: string;
  platform: string;
};

const DATASET_TASKS: TrendDatasetTask[] = [
  { dataset: 'videos', platform: 'tiktok' },
  { dataset: 'videos', platform: 'youtube' },
  { dataset: 'hashtags', platform: 'instagram' },
];

function edge(source: string, target: string): WorkflowEdge {
  return {
    id: `${source}-to-${target}`,
    source,
    target,
    targetHandle: 'previous',
  };
}

function refreshNodes(includeExpiration: boolean): WorkflowVisualNode[] {
  const nodes: WorkflowVisualNode[] = [];
  if (includeExpiration) {
    nodes.push(
      actionNode(
        TRENDS_MAINTENANCE_ACTION_IDS.EXPIRE_TRENDS,
        'expire-trends',
        0,
        ['request'],
      ),
      actionNode(
        TRENDS_MAINTENANCE_ACTION_IDS.EXPIRE_VIDEOS,
        'expire-videos',
        120,
        ['request'],
      ),
      actionNode(
        TRENDS_MAINTENANCE_ACTION_IDS.EXPIRE_HASHTAGS,
        'expire-hashtags',
        240,
        ['request'],
      ),
      actionNode(
        TRENDS_MAINTENANCE_ACTION_IDS.EXPIRE_SOUNDS,
        'expire-sounds',
        360,
        ['request'],
      ),
    );
  }
  const offset = includeExpiration ? 480 : 0;
  nodes.push(
    actionNode(
      TRENDS_MAINTENANCE_ACTION_IDS.FETCH_GLOBAL,
      'fetch-global',
      offset,
      ['request'],
    ),
    actionNode('workflow.for-each', 'refresh-datasets', offset + 120, [], {
      childWorkflowId: TRENDS_MAINTENANCE_WORKFLOW_IDS.DATASET_TASK,
      itemInputKey: 'task',
      items: DATASET_TASKS,
      maxConcurrency: 3,
      mode: 'await',
    }),
    actionNode(
      TRENDS_MAINTENANCE_ACTION_IDS.FETCH_SOUNDS,
      'fetch-sounds',
      offset + 240,
      ['request'],
    ),
    actionNode(
      TRENDS_MAINTENANCE_ACTION_IDS.PRECOMPUTE_PREVIEW,
      'precompute-preview',
      offset + 360,
      ['request'],
    ),
  );
  return nodes;
}

function refreshEdges(includeExpiration: boolean): WorkflowEdge[] {
  const order = [
    ...(includeExpiration
      ? ['expire-trends', 'expire-videos', 'expire-hashtags', 'expire-sounds']
      : []),
    'fetch-global',
    'refresh-datasets',
    'fetch-sounds',
    'precompute-preview',
  ];
  return order
    .slice(1)
    .map((target, index) => edge(order[index] ?? 'expire-hashtags', target));
}

function maintenanceDefinition(
  canonicalId: string,
  label: string,
  includeExpiration: boolean,
): SystemWorkflowGraphDefinition {
  return {
    canonicalId,
    definition: {
      edges: refreshEdges(includeExpiration),
      inputVariables: [
        {
          key: 'request',
          label: 'Trend maintenance request',
          required: true,
          type: 'json',
        },
      ],
      nodes: refreshNodes(includeExpiration),
    },
    description:
      'Refreshes global trend datasets through explicit atomic maintenance actions.',
    label,
    resultNodeId: 'precompute-preview',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 1,
  };
}

export function buildTrendDatasetTaskWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: TRENDS_MAINTENANCE_WORKFLOW_IDS.DATASET_TASK,
    definition: {
      edges: [],
      inputVariables: [
        { key: 'task', label: 'Dataset task', required: true, type: 'json' },
      ],
      nodes: [
        actionNode(
          TRENDS_MAINTENANCE_ACTION_IDS.FETCH_DATASET,
          'fetch-dataset',
          0,
          ['task'],
        ),
      ],
    },
    description: 'Fetches one platform-specific trend dataset.',
    label: 'Trend Dataset Task',
    resultNodeId: 'fetch-dataset',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 1,
  };
}

export function buildTrendsRefreshWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return maintenanceDefinition(
    TRENDS_MAINTENANCE_WORKFLOW_IDS.REFRESH,
    'Global Trends Refresh',
    true,
  );
}

export function buildScopedTrendTaskWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: TRENDS_MAINTENANCE_WORKFLOW_IDS.SCOPED_TASK,
    organizationModule: 'discovery',
    definition: {
      edges: [],
      inputVariables: [
        {
          key: 'task',
          label: 'Scoped trend task',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        actionNode(
          TRENDS_MAINTENANCE_ACTION_IDS.FETCH_SCOPED,
          'fetch-scoped',
          0,
          ['task'],
        ),
      ],
    },
    description:
      "Refreshes one connected account scope through native providers, or one brand's niche TikTok search.",
    label: 'Scoped Native Trend Task',
    resultNodeId: 'fetch-scoped',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 1,
  };
}

function scopedRefreshDefinition(options: {
  canonicalId: string;
  description: string;
  discoverParameters?: Record<string, unknown>;
  label: string;
}): SystemWorkflowGraphDefinition {
  return {
    canonicalId: options.canonicalId,
    definition: {
      edges: [
        {
          id: 'discover-to-refresh',
          source: 'discover-scoped',
          sourceHandle: 'items',
          target: 'refresh-scoped',
          targetHandle: 'items',
        },
      ],
      inputVariables: [
        {
          key: 'request',
          label: 'Scoped refresh request',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        actionNode(
          TRENDS_MAINTENANCE_ACTION_IDS.DISCOVER_SCOPED,
          'discover-scoped',
          0,
          ['request'],
          options.discoverParameters,
        ),
        actionNode('workflow.for-each-tenant', 'refresh-scoped', 180, [], {
          childWorkflowId: TRENDS_MAINTENANCE_WORKFLOW_IDS.SCOPED_TASK,
          // One tenant's failure is recorded in the parent result instead of
          // failing every other tenant's refresh (#5961).
          failureMode: 'collect',
          itemInputKey: 'task',
          maxConcurrency: SCOPED_REFRESH_MAX_CONCURRENCY,
          mode: 'await',
        }),
      ],
    },
    description: options.description,
    label: options.label,
    resultNodeId: 'refresh-scoped',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 1,
  };
}

export function buildScopedTrendsRefreshWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return scopedRefreshDefinition({
    canonicalId: TRENDS_MAINTENANCE_WORKFLOW_IDS.SCOPED_REFRESH,
    description:
      'Discovers connected social accounts and schedules tenant-isolated native trend refreshes.',
    label: 'Scoped Native Trends Refresh',
  });
}

export function buildNicheTrendsRefreshWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return scopedRefreshDefinition({
    canonicalId: TRENDS_MAINTENANCE_WORKFLOW_IDS.NICHE_REFRESH,
    description:
      'Discovers brands that read their trends this week and schedules one niche video search for each.',
    discoverParameters: { dataset: 'niche-videos' },
    label: 'Brand Niche Trends Refresh',
  });
}
