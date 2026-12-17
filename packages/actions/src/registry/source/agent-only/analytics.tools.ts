import type { SourceTool } from '../../../interfaces/source-tool.interface';

export const AGENT_ANALYTICS_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Get organization analytics, a post analytics snapshot, or analytics for the latest published post related to a selected content item. Use metric hooks for measured opening lines and source post IDs from up to 50 top posts. Use metric daily_brief for the selected brand’s scheduled coaching brief. Use metric organic_search for Search Console queries, pages, search opportunities, article briefs, sitemaps and sampled indexing checks.',
    name: 'get_analytics',
    parameters: {
      properties: {
        contentId: {
          description:
            'Existing content or ingredient ID to resolve to the latest related published post analytics.',
          type: 'string',
        },
        ingredientId: {
          description:
            'Existing ingredient ID to resolve to the latest related published post analytics.',
          type: 'string',
        },
        brandId: {
          type: 'string',
          description: 'Brand for hooks, daily brief or organic search.',
        },
        siteUrl: {
          type: 'string',
          description:
            'Exact connected Search Console property when several are available.',
        },
        minOutlierTier: {
          type: 'string',
          enum: ['outlier', 'breakout'],
          description:
            'Optional minimum performance tier for metric hooks only.',
        },
        metric: {
          description:
            'Specific metric to retrieve for organization summaries.',
          enum: [
            'hooks',
            'daily_brief',
            'organic_search',
            'engagement',
            'reach',
            'followers',
            'impressions',
            'clicks',
          ],
          type: 'string',
        },
        period: {
          description: 'Time period for organization analytics summaries.',
          enum: ['7d', '30d', '90d'],
          type: 'string',
        },
        postId: {
          description:
            'For hooks, restrict the library to this post. Otherwise fetch a direct snapshot.',
          type: 'string',
        },
      },
      required: [],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Analyze recent content performance over the last 30 days. Returns engagement rates grouped by content type, platform, and posting time, plus top-performing posts.',
    mcpDescription:
      'Analyze 30-day engagement by content type, platform and posting time, including top posts.',
    name: 'analyze_performance',
    parameters: {
      properties: {
        days: {
          description: 'Number of days to analyze (default 30)',
          type: 'number',
        },
      },
      required: [],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'List posts that beat their account baseline, with outlier ratio, tier, and snapshot provenance. Ratios are comparable only within one platform.',
    name: 'get_outlier_posts',
    parameters: {
      properties: {
        accountId: {
          description: 'Credential or social-source account id',
          type: 'string',
        },
        accountType: {
          description: 'Account identity type',
          enum: ['credential', 'social_source'],
          type: 'string',
        },
        brandId: {
          description: 'Limit results to one brand',
          type: 'string',
        },
        limit: {
          description: 'Maximum posts to return (default 20, max 50)',
          type: 'number',
        },
        platform: {
          description: 'Limit ranking to one platform',
          type: 'string',
        },
        tier: {
          description: 'Minimum outlier tier to include',
          enum: ['outlier', 'breakout'],
          type: 'string',
        },
      },
      required: [],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      "Read what worked for this brand: its own best posts for a format over a period, with views, saves and the average watch time the platform reported, and the strongest outliers from the outlier library with how many times their creator's typical post they reached. The person picks one as the reference on the card it shows. Call it before creating a video or image when the person has not named a reference. Read-only. With nothing to show it says so; offer to carry on without a reference. An outlier is numbers and a link only, never its footage.",
    name: 'get_what_worked',
    parameters: {
      properties: {
        brandId: {
          description:
            "Brand to read. Omit to use the thread's brand, or the whole organization.",
          type: 'string',
        },
        format: {
          description: 'Only posts of this format. Omit for any.',
          enum: ['image', 'video'],
          type: 'string',
        },
        periodDays: {
          default: 30,
          description: 'How far back to look, in days.',
          enum: [7, 30, 90],
          type: 'number',
        },
        platform: {
          description:
            'Only one platform, for example instagram or tiktok. Omit for all.',
          type: 'string',
        },
      },
      required: [],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
