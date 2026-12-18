import type { ClientService } from '@mcp/services/client.service';
import { toolDataText } from '@mcp/ui/card-text';

export const ANALYTICS_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  'get_video_analytics',
  'get_content_analytics',
  'get_linkedin_connection_status',
  'get_linkedin_analytics',
]);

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
      const videoId = args.videoId as string;
      const timeRange = (args.timeRange as string) || '7d';
      const analytics = await client.getVideoAnalytics(videoId, timeRange);
      return {
        structuredContent: { data: analytics },
        content: [
          {
            text: `Video Analytics (${timeRange}):\n\n${toolDataText(analytics, name)}`,
            type: 'text' as const,
          },
        ],
      };
    }
    case 'get_content_analytics': {
      if (!args?.contentId || !args.contentType) {
        throw new Error('contentId and contentType required');
      }

      const contentId = args.contentId as string;
      const contentType = args.contentType as string;

      if (contentType === 'video') {
        const analytics = await client.getVideoAnalytics(
          contentId,
          (args.timeRange as string) || '7d',
        );
        return {
          structuredContent: { data: analytics },
          content: [
            {
              text: `Analytics for ${contentType}:\n\n${toolDataText(analytics, name)}`,
              type: 'text' as const,
            },
          ],
        };
      }

      // Articles and images route through the canonical agent executor
      // (`get_analytics`), which already owns content→published-post
      // resolution, per-collection analytics rollups, and tenant scoping.
      const result = await client.executeAgentTool('get_analytics', {
        contentId,
      });

      if (!result.success) {
        throw new Error(
          result.error || `Failed to get analytics for ${contentType}`,
        );
      }

      return {
        structuredContent: { data: result.data },
        content: [
          {
            text: `Analytics for ${contentType} (lifetime totals):\n\n${toolDataText(result.data, name)}`,
            type: 'text' as const,
          },
        ],
      };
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
