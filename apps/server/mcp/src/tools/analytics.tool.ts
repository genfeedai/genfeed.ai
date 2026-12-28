import type { ClientService } from '@mcp/services/client.service';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import { withCardActions } from '@mcp/ui/card-action-views';
import { toolDataText } from '@mcp/ui/card-text';

export const ANALYTICS_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  'get_video_analytics',
  'get_content_analytics',
  'get_linkedin_connection_status',
  'get_linkedin_analytics',
]);

/**
 * A refusal (4xx) keeps its own reason. A server fault or a lost connection has
 * none to give, so the person is told the numbers could not be read.
 */
function unavailableAnalytics(error: unknown): unknown {
  if (!(error instanceof McpUpstreamError)) return error;
  if (error.status !== undefined && error.status < 500) return error;
  const unavailable = new McpUpstreamError(
    'Analytics are unavailable right now. The numbers could not be read, so do not report them as zero.',
    { retryAfterSeconds: error.retryAfterSeconds, status: error.status },
  );
  unavailable.report = error.report;
  return unavailable;
}

/**
 * Every content type reads through the canonical agent executor
 * (`get_analytics`), which owns content→published-post resolution, the metric
 * rollups and tenant scoping. A failed read throws, so it never looks like a
 * post nobody saw.
 */
async function readContentAnalytics(
  client: ClientService,
  name: string,
  contentId: string,
  contentType: string,
) {
  const result = await client
    .executeAgentTool('get_analytics', { contentId })
    .catch((error: unknown) => {
      throw unavailableAnalytics(error);
    });

  if (!result.success) {
    throw new Error(
      result.error || `Failed to get analytics for ${contentType}`,
    );
  }

  return withCardActions(
    {
      structuredContent: { data: result.data },
      content: [
        {
          text: `Analytics for ${contentType} (lifetime numbers):\n\n${toolDataText(result.data, name, { actions: result.nextActions })}`,
          type: 'text' as const,
        },
      ],
    },
    name,
    result.nextActions,
  );
}

export async function handleAnalyticsTool(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
) {
  switch (name) {
    case 'get_video_analytics': {
      if (!args?.videoId) {
        throw new Error('videoId required');
      }
      return readContentAnalytics(
        client,
        name,
        args.videoId as string,
        'video',
      );
    }
    case 'get_content_analytics': {
      if (!args?.contentId || !args.contentType) {
        throw new Error('contentId and contentType required');
      }
      return readContentAnalytics(
        client,
        name,
        args.contentId as string,
        args.contentType as string,
      );
    }
    case 'get_linkedin_connection_status': {
      const connectionStatus = await client.getLinkedInConnectionStatus();
      return {
        structuredContent: { data: connectionStatus },
        content: [
          {
            text: toolDataText(connectionStatus, name),
            type: 'text' as const,
          },
        ],
      };
    }
    case 'get_linkedin_analytics': {
      if (!args?.contentId) {
        throw new Error('contentId is required');
      }
      const linkedInAnalytics = await client.getLinkedInAnalytics(
        args.contentId as string,
        (args.timeRange as string) || '7d',
        ...(typeof args.brandId === 'string' ? [args.brandId] : []),
      );
      return {
        structuredContent: { data: linkedInAnalytics },
        content: [
          {
            text: toolDataText(linkedInAnalytics, name),
            type: 'text' as const,
          },
        ],
      };
    }
    default:
      throw new Error(`Unknown analytics tool: ${name}`);
  }
}
