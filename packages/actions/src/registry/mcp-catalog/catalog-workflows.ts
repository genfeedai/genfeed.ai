import {
  IS_YOUTUBE_APP_ONLY,
  YOUTUBE_APP_ONLY_MESSAGE,
} from '@genfeedai/contracts';
import { isOfferedCatalogWorkflow } from '@genfeedai/contracts/constants/workflow-catalog.constant';
import type { ToolParameterSchema } from '../../interfaces/tool-definition.interface';
import { McpToolInputError } from '../mcp-tool-input-error';
import { PINNED_CATALOG_WORKFLOWS } from './catalog-workflows.generated';

/**
 * The code-owned workflows a key runs. The API owns the graphs; its
 * `mcp-catalog-workflows.contract.spec.ts` fails when a key or a wording here
 * differs from them.
 */
const CODE_OWNED_RUNNABLE_WORKFLOWS: Readonly<Record<string, string>> = {
  'daily-brand-social-publishing':
    'Daily Brand Social Publishing: Daily X and LinkedIn content from fresh trends, account winners, and topics, using brand context. Creates quality-checked review drafts by default; enable automatic publishing explicitly.',
  'daily-trends-digest':
    'Daily Trends Digest: Scan the latest social trends daily and email a curated digest to the organization owner. Uses credits per delivered email.',
  'research-to-content':
    'Research to Content: Search the brand Knowledge library, then generate a draft post grounded in cited passages. The brand is bound at install time.',
  'source-maintenance':
    'Source Maintenance: Read a Knowledge source, recapture it when refresh is enabled, then read the resulting version. Archive is off by default. Schedule stays disabled until a source and policy are configured.',
};

const SYSTEM_ONLY_INSTALLABLE_WORKFLOWS: Readonly<Record<string, string>> = {
  'ad-sync-google':
    'Google Ads Sync: Daily Google Ads performance synchronization for connected Google Ads credentials.',
  'ad-sync-meta':
    'Meta Ads Sync: Daily Meta Ads performance synchronization for connected Facebook credentials.',
  'ad-sync-tiktok':
    'TikTok Ads Sync: Daily TikTok Ads performance synchronization for connected TikTok credentials.',
  'agent-campaign-orchestration':
    'Agent Campaign Orchestration: Per-organization campaign orchestration graph that discovers and executes due active campaigns.',
  'agent-campaign-trigger-evaluation':
    'Agent Campaign Trigger Evaluation: Per-organization campaign trigger graph that discovers and evaluates active campaigns with agents.',
  'outreach-campaign-dispatch':
    'Dispatch Active Campaigns: Discovers eligible outreach campaigns and durably schedules their reply or DM batch workflows.',
  'paid-creative-research-ingestion':
    'Competitor Paid-Creative Research: Checks provider readiness, discovers watched advertisers, and ingests each advertiser independently.',
  'proactive-agent-strategies':
    'Proactive Agent Strategies: Resets due credit windows and dispatches due proactive strategies through registered child workflows.',
  'ai-influencer-daily-posts':
    'Generate AI Influencer Daily Posts: Discovers enabled tenant personas, runs one durable child workflow per persona, and aggregates the results.',
  'content-learning.reconcile':
    'Reconcile Content Learning: Find posts that are missing learning checkpoints and queue them.',
  'content-learning.checkpoint':
    'Collect Learning Checkpoint: Record how one published post performed at a set age.',
  'content-learning.account-rebuild':
    'Rebuild Account Learning: Recalculate what one account has learned from its results.',
  'content-learning.dataset-train':
    'Train Content Learning Dataset: Run one authorized training job on a learning dataset.',
  'content-learning.evaluate':
    'Evaluate Content Learning: Run one authorized evaluation of the learning results.',
  'content-learning.retention':
    'Clean Up Learning Evidence: Remove learning evidence that has passed its expiry date.',
  'analytics-facebook-sync':
    'Facebook Analytics Sync: Hourly Facebook analytics collection for due published posts.',
  'analytics-social-sync':
    'Social Analytics Sync: Hourly social analytics collection for due Instagram, LinkedIn, Mastodon, Reddit, TikTok, and Pinterest posts.',
  'analytics-threads-sync':
    'Threads Analytics Sync: Hourly Threads analytics collection for due published posts.',
  'analytics-twitter-sync':
    'Twitter Analytics Sync: Half-hour X analytics collection for due published posts.',
  'analytics-sync':
    'Analytics Sync: Six-hour per-organization incremental analytics sync.',
  'content-engine-production':
    'Content Engine Production: Discovers eligible brands and plans and executes content for each brand.',
  'content-pipeline-autopilot':
    'Content Pipeline Autopilot: Discovers due personas and processes each through the content autopilot child workflow.',
  'content-loop-autopilot':
    "Content Loop Autopilot: Daily per-organization sweep: promote every connected brand's top performers from the analytics already synced into its harness performance-winners context so the content loop keeps improving without a human running it.",
  'reply-bot-polling':
    'Reply Bot Polling: Discovers active reply-bot credentials and polls each credential in a child workflow.',
  'social-trigger-polling':
    'Social Trigger Polling: Discovers active workflows with social triggers and polls each workflow independently.',
  'trend-summary-notifications-hourly':
    'Hourly Trend Summary Notifications: Prepares a trend digest, renders it once, and delivers through each configured channel.',
  'trend-summary-notifications-daily':
    'Daily Trend Summary Notifications: Prepares a trend digest, renders it once, and delivers through each configured channel.',
  'trend-summary-notifications-weekly':
    'Weekly Trend Summary Notifications: Prepares a trend digest, renders it once, and delivers through each configured channel.',
  'livestream-bot-session-processing':
    'Livestream Bot Session Processing: Discovers active livestream sessions and processes each in a child workflow.',
  'restream-chat-context-ingest':
    'Restream Chat Context Ingest: Loads the tenant-owned livestream bot and synchronizes its Restream chat context.',
};

/** Reads YouTube data, which outside agents may not while the app-only rule holds. */
const YOUTUBE_INSTALLABLE_WORKFLOWS: Readonly<Record<string, string>> = {
  'youtube-analytics-sync':
    'YouTube Analytics Sync: Hourly YouTube analytics collection for due published videos.',
};

/** The catalog keys `manage_workflow(action=execute)` runs, as of this build. */
export const MCP_RUNNABLE_WORKFLOWS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    Object.entries(PINNED_CATALOG_WORKFLOWS).filter(([key]) =>
      isOfferedCatalogWorkflow(key),
    ),
  ),
  ...CODE_OWNED_RUNNABLE_WORKFLOWS,
};

/** Every catalog id `manage_workflow(action=install)` installs over MCP. */
export const MCP_INSTALLABLE_WORKFLOWS: Readonly<Record<string, string>> = {
  'daily-trends-digest': CODE_OWNED_RUNNABLE_WORKFLOWS['daily-trends-digest'],
  'research-to-content': CODE_OWNED_RUNNABLE_WORKFLOWS['research-to-content'],
  'source-maintenance': CODE_OWNED_RUNNABLE_WORKFLOWS['source-maintenance'],
  ...SYSTEM_ONLY_INSTALLABLE_WORKFLOWS,
  ...(IS_YOUTUBE_APP_ONLY ? {} : YOUTUBE_INSTALLABLE_WORKFLOWS),
};

const SAVED_WORKFLOW_ID_SOURCE =
  '^(?:c[a-z0-9]{24}|[0-9a-fA-F]{24}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$';
const SAVED_WORKFLOW_ID_PATTERN = new RegExp(SAVED_WORKFLOW_ID_SOURCE);

/** Saved workflow ids are cuids; older shapes are UUIDs and 24-character hex ids. */
export function isSavedWorkflowId(id: string): boolean {
  return SAVED_WORKFLOW_ID_PATTERN.test(id);
}

function workflowChoices(workflows: Readonly<Record<string, string>>) {
  return Object.entries(workflows).map(([key, description]) => ({
    const: key,
    description,
  }));
}

function withProperty(
  schema: ToolParameterSchema,
  key: string,
  extra: Record<string, unknown>,
): ToolParameterSchema {
  const property = schema.properties[key];
  return {
    ...schema,
    properties: {
      ...schema.properties,
      [key]: { ...(property as Record<string, unknown>), ...extra },
    },
  };
}

/** Lists, in the schema itself, every catalog workflow the tool can start or install. */
export function withListedCatalogWorkflows(
  executionName: string,
  schema: ToolParameterSchema,
): ToolParameterSchema {
  if (executionName === 'execute_workflow') {
    return withProperty(schema, 'workflowId', {
      anyOf: [
        {
          description:
            'ID of a workflow saved in this workspace, from find_workflows(action=list).',
          pattern: SAVED_WORKFLOW_ID_SOURCE,
        },
        ...workflowChoices(MCP_RUNNABLE_WORKFLOWS),
        {
          description:
            'Key of a workflow added to the catalog later, from find_workflows(action=templates), which says what it does.',
          pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
        },
      ],
    });
  }
  if (executionName === 'install_system_workflow') {
    return withProperty(schema, 'canonicalId', {
      anyOf: workflowChoices(MCP_INSTALLABLE_WORKFLOWS),
    });
  }
  return schema;
}

/**
 * The key an `execute_workflow` call names when the build does not list it. It
 * may have joined the catalog since, so the caller asks the API's catalog.
 */
export function unlistedWorkflowKey(
  executionName: string,
  args: Record<string, unknown>,
): string | undefined {
  const id = args.workflowId;
  return executionName === 'execute_workflow' &&
    typeof id === 'string' &&
    !isSavedWorkflowId(id) &&
    !Object.hasOwn(MCP_RUNNABLE_WORKFLOWS, id)
    ? id
    : undefined;
}

export function unknownWorkflowError(id: string): McpToolInputError {
  return new McpToolInputError(
    `"${id.slice(0, 80)}" is not a workflow this tool runs. Pass the ID of a saved workflow from find_workflows(action=list), or a catalog key from find_workflows(action=templates).`,
    'workflowId',
  );
}

/** Refuses to install a system workflow the tool definition does not list. */
export function assertInstallableWorkflow(
  executionName: string,
  args: Record<string, unknown>,
): void {
  const id = args.canonicalId;
  if (
    executionName !== 'install_system_workflow' ||
    typeof id !== 'string' ||
    Object.hasOwn(MCP_INSTALLABLE_WORKFLOWS, id)
  )
    return;
  throw new McpToolInputError(
    Object.hasOwn(YOUTUBE_INSTALLABLE_WORKFLOWS, id)
      ? YOUTUBE_APP_ONLY_MESSAGE
      : `"${id.slice(0, 80)}" is not a workflow this tool installs. Pass an id listed in the canonicalId field.`,
    'canonicalId',
  );
}
