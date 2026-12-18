import type { SourceTool } from '../../../interfaces/source-tool.interface';

export const MCP_ANALYTICS_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description: 'Get detailed analytics for a specific video',
    name: 'get_video_analytics',
    parameters: {
      properties: {
        timeRange: {
          default: '7d',
          description: 'Time range for analytics',
          enum: ['24h', '7d', '30d', '90d', 'all'],
          type: 'string',
        },
        videoId: {
          description: 'The ID of the video',
          type: 'string',
        },
      },
      required: ['videoId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Get analytics for a specific piece of content (article, video, or image)',
    name: 'get_content_analytics',
    parameters: {
      properties: {
        contentId: {
          description: 'ID of the content',
          type: 'string',
        },
        contentType: {
          description: 'Type of content',
          enum: ['article', 'video', 'image'],
          type: 'string',
        },
        timeRange: {
          default: '7d',
          description: 'Time range for analytics',
          enum: ['24h', '7d', '30d', '90d', 'all'],
          type: 'string',
        },
      },
      required: ['contentId', 'contentType'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Get keyword performance report with quality scores, clicks, impressions, and cost',
    name: 'get_google_ads_keyword_performance',
    parameters: {
      properties: {
        customerId: {
          description: 'Google Ads customer ID',
          type: 'string',
        },
        endDate: {
          description: 'End date (YYYY-MM-DD)',
          type: 'string',
        },
        limit: {
          default: 100,
          description: 'Maximum number of keywords',
          type: 'number',
        },
        loginCustomerId: {
          description: 'Manager account customer ID',
          type: 'string',
        },
        startDate: {
          description: 'Start date (YYYY-MM-DD)',
          type: 'string',
        },
      },
      required: ['customerId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Get analytics for LinkedIn posts including impressions, engagement rate, reactions, comments, and shares. Requires a content ID.',
    name: 'get_linkedin_analytics',
    parameters: {
      properties: {
        brandId: {
          type: 'string',
          description:
            'Supply with a Genfeed post ID for the latest stored LinkedIn member statistics, including unavailable reasons. This snapshot is independent of timeRange.',
        },
        contentId: {
          description:
            'Performance record ID, or a Genfeed post ID when brandId is provided.',
          type: 'string',
        },
        timeRange: {
          default: '7d',
          description: 'Time range for analytics',
          enum: ['24h', '7d', '30d', '90d'],
          type: 'string',
        },
      },
      required: ['contentId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
