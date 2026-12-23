import type { SourceTool } from '../../../interfaces/source-tool.interface';

const ARTICLE_BRAND_ID_PROPERTY = {
  description:
    'Brand the article lives in. Defaults to your active brand; pass it when the article belongs to another brand of the organization.',
  type: 'string',
} as const;

const CONFIRMED_PROPERTY = {
  description:
    'Set true only after the person has explicitly agreed, in this conversation, to publish this article. Without it nothing is published.',
  type: 'boolean',
} as const;

const REMOVAL_CONFIRMED_PROPERTY = {
  description:
    'Set true only after the person has explicitly agreed, in this conversation, to this exact deletion. Without it nothing is deleted and the call returns what to confirm.',
  type: 'boolean',
} as const;

const MOVE_CONFIRMED_PROPERTY = {
  description:
    'Set true only after the person has explicitly agreed, in this conversation, to move these exact assets to this brand. Without it nothing moves and the call returns what to confirm.',
  type: 'boolean',
} as const;

const EDIT_CONFIRMED_PROPERTY = {
  description:
    'Set true only after the person has explicitly agreed, in this conversation, to this exact edit (and whether it edits on the social network or only updates Genfeed). Without it nothing changes and the call returns what to confirm.',
  type: 'boolean',
} as const;

const ARTICLE_IMAGE_URL_NOTE =
  'Use the hosted https url of a Library asset or of a finished media upload.';

const ARTICLE_SELECTOR_PROPERTIES = {
  articleId: { type: 'string' },
  brandId: { type: 'string' },
  query: { type: 'string' },
  category: { type: 'string' },
  limit: { type: 'number' },
} as const;

export const MCP_CONTENT_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Import a complete reviewed HTML article into the connected organization as an unpublished draft. Preserves supplied content without generation. Review the draft before publishing it separately.',
    mcpDescription:
      'Import reviewed HTML unchanged as an unpublished organization article draft. Review before separate publication; no generation.',
    name: 'create_article_draft',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['label', 'slug', 'summary', 'content'],
      properties: {
        label: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description: 'Article title',
        },
        slug: {
          type: 'string',
          minLength: 1,
          maxLength: 160,
          pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
          description: 'Stable canonical URL slug',
        },
        summary: {
          type: 'string',
          minLength: 1,
          maxLength: 500,
          description: 'Search-facing article summary',
        },
        content: {
          type: 'string',
          minLength: 1,
          maxLength: 250000,
          description: 'Full reviewed article HTML; no generation prompt',
        },
        coverImageUrl: {
          type: 'string',
          description: `Optional absolute HTTPS cover image URL. ${ARTICLE_IMAGE_URL_NOTE}`,
        },
        brandId: {
          description:
            'Brand that owns the article. Defaults to your active brand.',
          type: 'string',
        },
      },
    },
  },
  {
    creditCost: 0,
    description:
      'Change an existing article in the connected organization: title, slug, summary, HTML content, cover image and publication date. Never changes publication status; publish separately. Inline images are <img src> tags in the content HTML that use a hosted Library or upload URL.',
    mcpDescription:
      'Update an existing article: label, slug, summary, HTML content, coverImageUrl and publishedAt. Pass only the fields to change. Never publishes. Inline images are <img> tags in content. Pass brandId when the article is not in your active brand.',
    name: 'update_article_draft',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['articleId'],
      properties: {
        articleId: {
          type: 'string',
          minLength: 1,
          description: 'Article to update',
        },
        brandId: ARTICLE_BRAND_ID_PROPERTY,
        label: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description: 'New article title',
        },
        slug: {
          type: 'string',
          minLength: 1,
          maxLength: 160,
          pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
          description: 'New canonical URL slug',
        },
        summary: {
          type: 'string',
          minLength: 1,
          maxLength: 500,
          description: 'New search-facing summary',
        },
        content: {
          type: 'string',
          minLength: 1,
          maxLength: 250000,
          description: `Full replacement article HTML. Put inline images as <img src="https://..."> tags. ${ARTICLE_IMAGE_URL_NOTE}`,
        },
        coverImageUrl: {
          type: 'string',
          description: `New absolute HTTPS cover image URL. ${ARTICLE_IMAGE_URL_NOTE}`,
        },
        publishedAt: {
          type: 'string',
          description:
            'New publication date as an ISO 8601 timestamp, for example 2026-11-17T08:00:00.000Z. Articles publish on Tuesdays and Thursdays (UTC), one article per day. Changes the date only, never the status.',
        },
      },
    },
  },
  {
    creditCost: 0,
    description:
      'Get an expiring signed preview URL for an owned article in the connected organization. Treat the URL as a bearer credential; do not send it to analytics or logs.',
    name: 'get_article_preview',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['articleId'],
      properties: {
        articleId: {
          type: 'string',
          minLength: 1,
          description: 'Owned article ID',
        },
        brandId: ARTICLE_BRAND_ID_PROPERTY,
      },
    },
  },
  {
    creditCost: 0,
    description:
      'Publish an owned reviewed article on the public website, or deliver/schedule it to a connected X, Ghost, WordPress, Medium or Dev.to account when credentialId is passed. Confirm with the person first: the first call publishes nothing, and after they agree in this conversation you repeat it with confirmed true. Review the article before requesting publication. Without credentialId, changes website publication status without regenerating the body or replacing an existing publication date.',
    mcpDescription:
      'Publish an owned reviewed article publicly, or deliver/schedule it to a connected X, Ghost, WordPress, Medium or Dev.to account with credentialId (optional mode: publish, draft, schedule and scheduledDate). First call publishes nothing; after the person agrees in this conversation, repeat with confirmed true.',
    name: 'publish_article',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['articleId'],
      properties: {
        articleId: {
          type: 'string',
          minLength: 1,
          description: 'Reviewed article ID to publish or deliver',
        },
        brandId: ARTICLE_BRAND_ID_PROPERTY,
        credentialId: {
          type: 'string',
          minLength: 1,
          description:
            'Optional connected X, Ghost, WordPress, Medium or Dev.to credential ID to deliver or schedule the article to. Omit to publish on the public website.',
        },
        mode: {
          type: 'string',
          enum: ['publish', 'draft', 'schedule'],
          description:
            'Delivery mode when credentialId is passed: publish (default), draft (provider draft on X or Dev.to), or schedule (requires scheduledDate).',
        },
        scheduledDate: {
          type: 'string',
          description:
            'ISO 8601 future timestamp when delivering with credentialId and mode=schedule.',
        },
        confirmed: CONFIRMED_PROPERTY,
      },
    },
  },
  {
    creditCost: 0,
    description:
      'Delete a post from Genfeed, a published one included, with deleteMedia the Library media only that post uses, and with deleteOnPlatform the post on its social network first (X, Mastodon and Facebook Pages only; any other platform is refused and nothing is deleted, and so is the whole call when the network refuses). Without deleteOnPlatform the network copy stays live until the owner deletes it there, and the result says so (deletedOnPlatform false). The post disappears from get_content(action=posts) and its public page stops serving it. Media that another post still uses is kept and reported. Confirm with the person first: the first call deletes nothing, and after they agree in this conversation, with the post and media named, you repeat it with confirmed true. Afterwards read back with get_content(action=posts, postId) and get_assets to confirm both are gone.',
    mcpDescription:
      'Delete a post from Genfeed (published ones too), with deleteMedia the Library media only it uses, and with deleteOnPlatform the post on its network (X, Mastodon and Facebook Pages only; refused elsewhere). Without deleteOnPlatform the network copy stays (deletedOnPlatform false). First call deletes nothing; after the person agrees in this conversation, repeat with confirmed true, then read back with get_content(posts) and get_assets.',
    name: 'delete_post',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['postId'],
      properties: {
        postId: {
          type: 'string',
          minLength: 1,
          description: 'Post to delete',
        },
        brandId: {
          description:
            'Brand the post belongs to. Optional; a post of another brand is then not found.',
          type: 'string',
        },
        deleteMedia: {
          description:
            'Also delete the Library media attached to this post that no other post uses. Default false.',
          type: 'boolean',
        },
        deleteOnPlatform: {
          description:
            'Also delete the post on its social network first. Supported on X, Mastodon and Facebook Pages; any other platform is refused and nothing is deleted. Default false: the network copy stays.',
          type: 'boolean',
        },
        confirmed: REMOVAL_CONFIRMED_PROPERTY,
      },
    },
  },
  {
    creditCost: 0,
    description:
      'Edit a published post on its social network and update Genfeed to match, or pass localOnly true to update only Genfeed’s stored copy after a manual edit on a network that offers no edit call (such as X, Instagram, Threads or TikTok). By default (localOnly false), the network copy changes first (LinkedIn, Facebook Pages except videos, Mastodon, Dev.to, Reddit, WordPress, Ghost, Beehiiv, Shopify, Discord, Slack, Telegram, Google Business); YouTube is available only in the Genfeed app, and any other network is refused and nothing changes, and if the network refuses nothing changes in Genfeed either. Pass at least one of description or label. Confirm with the person first: the first call changes nothing, and after they agree in this conversation, with the post and exact new text shown, repeat it with confirmed true.',
    mcpDescription:
      'Edit a published post on its social network (LinkedIn, Facebook Pages except videos, Mastodon, Dev.to, Reddit, WordPress, Ghost, Beehiiv, Shopify, Discord, Slack, Telegram, Google Business) and in Genfeed, or pass localOnly true to update only Genfeed’s stored copy after a manual edit on the network (e.g. X or Instagram). YouTube is available only in the Genfeed app. First call changes nothing; repeat with confirmed true after the person agrees.',
    name: 'edit_published_post',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['postId'],
      properties: {
        postId: {
          type: 'string',
          minLength: 1,
          description: 'Published post ID to edit',
        },
        brandId: {
          description:
            'Brand the post belongs to. Optional; a post of another brand is then not found.',
          type: 'string',
        },
        description: {
          description:
            'New body or caption of the post (plain text or HTML). Omit to keep the stored text.',
          type: 'string',
        },
        label: {
          description:
            'New title, on networks that keep a title next to the body or when localOnly is true. Omit to keep the stored title.',
          type: 'string',
        },
        localOnly: {
          description:
            'When true, update only Genfeed’s stored copy without calling the social network (use when the post was already edited manually on X, Instagram or another network). Default false.',
          type: 'boolean',
        },
        confirmed: EDIT_CONFIRMED_PROPERTY,
      },
    },
  },
  {
    creditCost: 0,
    description:
      'Delete a Library asset (image, video, audio) by assetId. Posts that already use it keep it and still publish with it; nothing new can use it. To drop media from a post, edit or delete the post. Confirm with the person first: the first call deletes nothing, and after they agree in this conversation, with the asset named, you repeat it with confirmed true. Afterwards read back with get_assets to confirm it is gone.',
    mcpDescription:
      'Delete a Library asset by assetId. First call deletes nothing; after the person agrees in this conversation, repeat with confirmed true, then read back with get_assets.',
    name: 'delete_asset',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['assetId'],
      properties: {
        assetId: {
          type: 'string',
          minLength: 1,
          description: 'Library asset (ingredient) id from get_assets',
        },
        confirmed: REMOVAL_CONFIRMED_PROPERTY,
      },
    },
  },
  {
    creditCost: 0,
    description:
      "Save a Library image as a character (a reference) of the brand, so it shows under References and @handle mentions use it in generation. The image is the character's primary reference: a character sheet or a clear photo of the person, already in the brand's Library (upload it first with upload_media). Costs no credits. The image must be a completed image of this brand. The handle is 2 to 32 lowercase letters, digits, hyphens or underscores and must be unique among the brand's characters. Afterwards read back with get_assets type character.",
    mcpDescription:
      'Save a completed Library image of the brand as a character (reference) with a handle and label. Free. Read back with get_assets type character.',
    name: 'save_character',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['assetId', 'handle', 'label'],
      properties: {
        assetId: {
          type: 'string',
          minLength: 1,
          description:
            'Library image (ingredient) id from get_assets or upload_media: the character sheet or photo',
        },
        brandId: {
          type: 'string',
          description:
            'Brand that owns the character and the image. Required when the organization has more than one brand.',
        },
        handle: {
          type: 'string',
          minLength: 2,
          maxLength: 32,
          pattern: '^[a-z0-9_-]{2,32}$',
          description:
            'Unique handle used to mention the character, for example vincent',
        },
        label: {
          type: 'string',
          minLength: 1,
          maxLength: 120,
          description: 'Display name, for example Vincent',
        },
      },
    },
  },
  {
    creditCost: 0,
    description:
      'Move up to 100 Library assets (images, videos, audio) by assetIds to targetBrandId, which may be a brand of another organization the person belongs to. Prompts, metadata and generation history go with each asset. A folder or tag the target brand cannot see is let go, and an asset that a post, character, brand or Library element uses, or that is still generating, is refused and stays. Confirm with the person first: the first call moves nothing, and after they agree in this conversation, with the assets and the brand named, you repeat it with confirmed true. Afterwards read back with get_assets in the target brand.',
    mcpDescription:
      'Move up to 100 Library assets by assetIds to targetBrandId, in this or another organization the person belongs to. First call moves nothing; after the person agrees, repeat with confirmed true, then read back with get_assets.',
    name: 'move_library_assets',
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['assetIds', 'targetBrandId'],
      properties: {
        assetIds: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          items: { type: 'string', minLength: 1 },
          description: 'Library asset (ingredient) ids from get_assets',
        },
        targetBrandId: {
          type: 'string',
          minLength: 1,
          description:
            'Brand the assets move to, from get_context(action=brands); its organization is the one the assets join',
        },
        confirmed: MOVE_CONFIRMED_PROPERTY,
      },
    },
  },
  {
    creditCost: 0,
    description:
      'Get one article by articleId, or search published articles by query (optionally filtered by category). Pass exactly one of articleId or query.',
    mcpDescription:
      'Read by articleId or search published articles by query, optionally category-filtered. Pass exactly one of articleId or query.',
    name: 'get_articles',
    parameters: {
      oneOf: [
        {
          additionalProperties: false,
          properties: ARTICLE_SELECTOR_PROPERTIES,
          required: ['articleId'],
          type: 'object',
        },
        {
          additionalProperties: false,
          properties: ARTICLE_SELECTOR_PROPERTIES,
          required: ['query'],
          type: 'object',
        },
      ],
      properties: {
        articleId: {
          description: 'The article to retrieve.',
          minLength: 1,
          pattern: '\\S',
          type: 'string',
        },
        brandId: {
          description:
            'Only with articleId: the brand the article lives in (defaults to your active brand). Not allowed with query: a search covers the whole organization.',
          type: 'string',
        },
        query: {
          description: 'Search query over published articles.',
          minLength: 1,
          pattern: '\\S',
          type: 'string',
        },
        category: {
          description: 'Search only. Filter by category.',
          type: 'string',
        },
        limit: {
          default: 10,
          description: 'Search only. Maximum results to return.',
          maximum: 50,
          type: 'number',
        },
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
];
