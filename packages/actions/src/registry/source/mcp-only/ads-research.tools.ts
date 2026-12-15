import type { SourceTool } from '../../../interfaces/source-tool.interface';

export const MCP_ADS_RESEARCH_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Search already-saved public competitor ads in the discovery corpus by keyword, platform, country, and media type without running a live archive scrape',
    mcpDescription:
      'Read already-saved public competitor ads from the discovery corpus by keyword, platform, country, and media type (free, no live archive call).',
    name: 'get_ads_discover',
    parameters: {
      properties: {
        brandId: {
          description:
            'Organization-owned brand ID. Include it to read durable saved ads with stable public adPerformanceId values.',
          type: 'string',
        },
        countries: {
          description:
            'Optional ISO-3166-1 alpha-2 country codes (up to 3, e.g. ["US"]). TikTok covers EEA, UK, and Switzerland.',
          items: { type: 'string' },
          maxItems: 3,
          type: 'array',
        },
        keyword: {
          description:
            'Keyword to match against saved public ads (2 to 120 characters; competitor domain or AR advertiser ID for Google/YouTube).',
          maxLength: 120,
          minLength: 2,
          type: 'string',
        },
        limit: {
          default: 24,
          description: 'Maximum saved ads to return (1 to 50).',
          maximum: 50,
          minimum: 1,
          type: 'number',
        },
        mediaType: {
          default: 'visual',
          description: 'Creative media filter.',
          enum: ['visual', 'image', 'video'],
          type: 'string',
        },
        platform: {
          default: 'meta',
          description: 'Public ad archive platform to read saved ads for.',
          enum: ['meta', 'tiktok', 'google', 'youtube'],
          type: 'string',
        },
      },
      required: ['keyword'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Run a live keyword search against the Meta Ad Library (or TikTok Ads Library), persist matching ads into the tenant public research corpus, and return each ad with its stable public ID for research_detail. Gated by research scan limits and a per-query cooldown',
    mcpDescription:
      'Search the Meta Ad Library (or TikTok Ads Library) live by keyword, persist results into the public ads corpus, and return stable public ad IDs. Gated by scan limits and cooldown.',
    name: 'get_ads_search',
    parameters: {
      properties: {
        brandId: {
          description:
            'Optional organization-owned brand ID to scope saved ads to; defaults to the session brand.',
          type: 'string',
        },
        countries: {
          description:
            'Optional ISO-3166-1 alpha-2 country codes (up to 3, e.g. ["US"]). TikTok covers EEA, UK, and Switzerland.',
          items: { type: 'string' },
          maxItems: 3,
          type: 'array',
        },
        keyword: {
          description:
            'Keyword phrase to search in the live ad library (2 to 100 characters, e.g. "lip balm").',
          maxLength: 100,
          minLength: 2,
          type: 'string',
        },
        limit: {
          default: 10,
          description: 'Maximum ads to fetch and persist (1 to 20).',
          maximum: 20,
          minimum: 1,
          type: 'number',
        },
        mediaType: {
          default: 'visual',
          description: 'Creative media filter.',
          enum: ['visual', 'image', 'video'],
          type: 'string',
        },
        platform: {
          default: 'meta',
          description:
            'Public ad library platform to search live (meta or tiktok).',
          enum: ['meta', 'tiktok'],
          type: 'string',
        },
      },
      required: ['keyword'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
