import type { SourceTool } from '../../../interfaces/source-tool.interface';
import type { ToolParameterSchema } from '../../../interfaces/tool-definition.interface';
import { JSON_OBJECT_SCHEMA } from '../../contracts/schema-builders';

const credentialPlatforms = [
  'youtube',
  'instagram',
  'tiktok',
  'facebook',
  'google_ads',
  'google_search_console',
  'twitter',
  'linkedin',
  'pinterest',
  'reddit',
  'discord',
  'telegram',
  'twitch',
  'medium',
  'threads',
  'fanvue',
  'slack',
  'wordpress',
  'snapchat',
  'whatsapp',
  'mastodon',
  'ghost',
  'shopify',
  'beehiiv',
  'bluesky',
  'unipile',
  'devto',
  'product_hunt',
  'hacker_news',
  // The brand's own profile at genfeed.ai/@handle: a built-in channel.
  'genfeed',
];

const attachmentSchema = {
  properties: {
    body: { type: 'string' },
    kind: {
      enum: ['comment', 'thread', 'signature'],
      type: 'string',
    },
    order: { minimum: 0, type: 'number' },
    platform: { type: 'string' },
  },
  required: ['body', 'kind'],
  type: 'object',
};

const mediaSchema = {
  properties: {
    assetId: { type: 'string' },
    kind: { type: 'string' },
    order: { minimum: 0, type: 'number' },
  },
  required: ['assetId'],
  type: 'object',
};

const recurrenceSchema = {
  properties: {
    endDate: { description: 'ISO 8601', type: 'string' },
    frequency: {
      enum: ['daily', 'weekly', 'monthly', 'yearly', 'never'],
      type: 'string',
    },
    interval: { minimum: 1, type: 'number' },
    maxRepeats: { minimum: 0, type: 'number' },
    weekdays: {
      description: 'Weekdays',
      items: { type: 'number' },
      type: 'array',
    },
  },
  required: ['frequency', 'interval'],
  type: 'object',
};

const audienceVisibilitySchema = {
  description: 'Audience visibility',
  enum: ['public', 'private', 'unlisted'],
  type: 'string',
};

const targetSchema = {
  properties: {
    attachments: { items: attachmentSchema, type: 'array' },
    caption: {
      description:
        'Text for this channel only. Omit to use the release baseContent.',
      type: 'string',
    },
    credentialId: { type: 'string' },
    order: { minimum: 0, type: 'number' },
    platform: {
      enum: credentialPlatforms,
      type: 'string',
    },
    scheduledDate: { description: 'ISO 8601', type: 'string' },
    settings: { ...JSON_OBJECT_SCHEMA },
    timezone: { description: 'IANA', type: 'string' },
    visibility: audienceVisibilitySchema,
  },
  required: ['credentialId', 'platform'],
  type: 'object',
};

const releaseCreateProperties = {
  attachments: { items: attachmentSchema, type: 'array' },
  baseContent: { type: 'string' },
  brandId: { type: 'string' },
  campaignId: {
    type: 'string',
    description: 'Native content campaign in the same brand.',
  },
  media: { items: mediaSchema, type: 'array' },
  recurrence: recurrenceSchema,
  scheduledDate: { description: 'ISO 8601, with offset', type: 'string' },
  status: {
    enum: ['draft', 'scheduled'],
    type: 'string',
  },
  targets: {
    items: targetSchema,
    minItems: 1,
    type: 'array',
  },
  timezone: { description: 'IANA', type: 'string' },
  title: { type: 'string' },
};

const releaseCreateSchema = {
  properties: releaseCreateProperties,
  required: ['title', 'baseContent', 'timezone', 'targets'],
  type: 'object',
};

/** One approval covers at most this many releases (a week at 4 hours is 42). */
export const MAX_BATCH_RELEASES = 50;

const releaseUpdateProperties = {
  campaignId: {
    type: ['string', 'null'],
    description:
      'Assign or clear the native campaign; must match the release brand.',
  },
  attachments: { items: attachmentSchema, type: 'array' },
  baseContent: { type: 'string' },
  media: { items: mediaSchema, type: 'array' },
  recurrence: { ...recurrenceSchema, type: ['object', 'null'] },
  scheduledDate: { type: 'string' },
  timezone: { type: 'string' },
  title: { type: 'string' },
};

const targetUpdateProperties = {
  order: { minimum: 0, type: 'number' },
  scheduledDate: { type: 'string' },
  settings: { ...JSON_OBJECT_SCHEMA },
  timezone: { type: 'string' },
  visibility: audienceVisibilitySchema,
};

const updateProperties = {
  ...releaseUpdateProperties,
  ...targetUpdateProperties,
};

/**
 * Thin MCP access to the canonical `/post-groups` scheduler lifecycle plus the
 * existing channel-capability and brand publishing-readiness routes.
 */
const SCHEDULER_CAPABILITIES_PARAMETERS: ToolParameterSchema = {
  properties: {
    platform: {
      description: 'One channel to describe. Omit to list all channels.',
      enum: credentialPlatforms,
      type: 'string',
    },
    includeHidden: {
      description:
        'List only. Include hidden channels that exist but refuse scheduling.',
      type: 'boolean',
    },
    includePlanned: {
      description:
        'List only. Include planned channels with no live publish path yet.',
      type: 'boolean',
    },
  },
  type: 'object',
};

const SCHEDULER_VALIDATE_PARAMETERS: ToolParameterSchema = {
  properties: {
    caption: {
      description: 'Caption or shared base content to validate',
      type: 'string',
    },
    credentialId: { type: 'string' },
    media: {
      description: 'Media items for this target',
      items: {
        properties: {
          id: { type: 'string' },
          isAnimated: {
            description: 'Whether the source media is animated (GIF)',
            type: 'boolean',
          },
          kind: {
            enum: ['image', 'video', 'short_video', 'carousel', 'link'],
            type: 'string',
          },
        },
        required: ['kind'],
        type: 'object',
      },
      type: 'array',
    },
    platform: {
      enum: credentialPlatforms,
      type: 'string',
    },
    publishMode: {
      enum: ['draft', 'publish_now', 'scheduled'],
      type: 'string',
    },
    scheduledDate: {
      type: 'string',
      description:
        'ISO 8601 date with UTC offset. Include credentialId to check spacing against scheduled and published posts.',
    },
    settings: {
      description: 'Publishing settings',
      ...JSON_OBJECT_SCHEMA,
    },
    visibility: audienceVisibilitySchema,
  },
  required: ['platform'],
  type: 'object',
};

const confirmedSchema = {
  description:
    'Set true only after the person has explicitly agreed, in this conversation, to exactly this call. Without it the call publishes nothing and returns what to confirm.',
  type: 'boolean',
} as const;

const releasesBatchSchema = {
  description:
    'A batch of releases for one organization, confirmed once. Use instead of release. Each release is one post on one channel (one target; no recurrence, attachments or target settings): send one release per channel.',
  items: releaseCreateSchema,
  maxItems: MAX_BATCH_RELEASES,
  minItems: 1,
  type: 'array',
} as const;

export const MCP_SCHEDULER_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Create a multi-channel release from prepared content and existing media. Use after check_channel(action=validate) for each channel. status draft (the default) saves for review; status scheduled or a scheduledDate requests future publishing, including recurring releases. Pass one release in `release`, or a whole week in `releases` (1 to 50, one organization, one confirmation for the batch): every release is validated on its own, invalid ones are named in the result and left out. Scheduling never waits in the web approvals queue: the first call schedules nothing and returns what to confirm; show it to the person, and only after they agree in this conversation repeat the same call with confirmed true. Drafts need no confirmation.',
    mcpDescription:
      'Create a multi-channel release from prepared text/media after check_channel(action=validate) for each channel. Default draft saves for review; scheduled status or scheduledDate requests future/recurring publishing. Pass `release` (one) or `releases` (1-50, one organization, one confirmation): each is validated alone, invalid ones are named and left out. To schedule, ask the person first: the first call schedules nothing; after they agree in this conversation, repeat it with confirmed true. Drafts need no confirmation.',
    name: 'create_scheduled_release',
    parameters: {
      properties: {
        confirmed: confirmedSchema,
        idempotencyKey: {
          description:
            'Optional. Leave it out for a normal retry: an identical call repeated within ten minutes returns the release already made instead of creating a second one. Pass your own key only when a retry may come later than that.',
          type: 'string',
        },
        release: releaseCreateSchema,
        releases: releasesBatchSchema,
      },
      // Exactly one of the two, so a client that validates against the schema
      // refuses a call with both or neither before it reaches the server.
      oneOf: [
        {
          properties: { release: releaseCreateSchema },
          required: ['release'],
          type: 'object',
        },
        {
          properties: { releases: releasesBatchSchema },
          required: ['releases'],
          type: 'object',
        },
      ],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Get one scheduled release by ID: channel targets, validation/execution state, attachments, recurrence, and transition history.',
    name: 'get_scheduled_release',
    parameters: {
      properties: {
        releaseId: { type: 'string' },
      },
      required: ['releaseId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Plan a follow-up before or after publication. For an X quote use the source target post ID, not a release ID or X URL, and a connected X destination in any authorized brand of the same organization. delayMinutes starts when the source publishes and its X ID is available. List by brandId and optional sourcePostId. Plan with a followUp object. Update with followUpId and changes to request a new review. To approve, show the person the source, destination, action, copy and timing, then pass followUpId and the exact reviewFingerprint they accepted. Cancel by followUpId. Confirm writes with the person first.',
    name: 'manage_post_follow_up',
    parameters: {
      properties: {
        operation: {
          type: 'string',
          enum: ['list', 'plan', 'update', 'approve', 'cancel'],
        },
        brandId: { type: 'string' },
        sourcePostId: { type: 'string' },
        followUpId: { type: 'string' },
        reviewFingerprint: { type: 'string' },
        confirmed: confirmedSchema,
        changes: {
          ...JSON_OBJECT_SCHEMA,
          description:
            'Editable timing, commentary, missed-time policy or destination. Edits invalidate approval.',
        },
        followUp: {
          type: 'object',
          properties: {
            sourcePostId: { type: 'string' },
            destinationCredentialId: { type: 'string' },
            action: {
              type: 'string',
              enum: ['quote', 'repost', 'reshare', 'story_promotion'],
            },
            commentary: { type: 'string' },
            scheduledAt: {
              type: 'string',
              description: 'ISO 8601 time, or pass delayMinutes instead.',
            },
            delayMinutes: { type: 'integer', minimum: 0 },
            missedTimePolicy: {
              type: 'string',
              enum: ['hold', 'publish_late', 'skip'],
            },
            missedTimeWindowMinutes: { type: 'integer', minimum: 1 },
            idempotencyKey: { type: 'string' },
          },
          required: ['sourcePostId', 'destinationCredentialId', 'action'],
        },
      },
      required: ['operation'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Change content, media, recurrence or timing on an existing release, or replies, scheduling or settings on one target. Attachments replace the replies at that scope and [] clears them: scope=release for every channel, scope=target for one. Use get_scheduled_release to inspect its current content, queued replies and state, then check_channel(action=validate) before changing publishing settings. Changes to already-live content may update public posts. The first call changes nothing and returns what to confirm; after the person agrees in this conversation, repeat it with confirmed true.',
    mcpDescription:
      "Update release content/media/recurrence/timing or one target's replies/scheduling/settings. Attachments replace replies at that scope; [] clears. Inspect get_scheduled_release first (it lists queued replies); check_channel(action=validate) before publishing-setting changes. Live-content changes may update public posts. First call changes nothing; after the person agrees in this conversation, repeat with confirmed true.",
    name: 'update_scheduled_release',
    parameters: {
      properties: {
        changes: {
          properties: updateProperties,
          type: 'object',
        },
        confirmed: confirmedSchema,
        releaseId: { type: 'string' },
        scope: {
          enum: ['release', 'target'],
          type: 'string',
        },
        targetId: {
          description: 'Required if scope=target',
          type: 'string',
        },
      },
      required: ['releaseId', 'scope', 'changes'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Request cancel, reopen, pause, resume or publish-now for an existing release. reopen undoes a cancel on the same release (back to a draft, or scheduled again at scheduledDate): use it instead of creating a new release for a post that was cancelled. Use get_scheduled_release to review exact content, channels and timing; check check_channel(action=validate) before publish-now, and confirm the selected publishing credential is still connected before resume. publish-now requests immediate public posting and resume may restart scheduled or recurring posting. publish-now, resume and reopen with scheduledDate change nothing on the first call: show the person what returns, and after they agree in this conversation repeat the call with confirmed true. cancel, pause and reopen without scheduledDate need no confirmation.',
    mcpDescription:
      'Request cancel, reopen, pause, resume or publish-now. reopen undoes a cancel on the same release (draft, or scheduled again at scheduledDate): never create a new release for a cancelled post. First review content/channels/timing with get_scheduled_release; check_channel(action=validate) before publish-now; verify the publishing credential remains connected before resume. publish-now requests immediate public posting; resume may restart scheduled/recurring posting. publish-now, resume and reopen with scheduledDate: first call changes nothing; after the person agrees in this conversation, repeat with confirmed true. cancel, pause and reopen without scheduledDate need none.',
    name: 'control_scheduled_release',
    parameters: {
      properties: {
        action: {
          enum: ['cancel', 'reopen', 'pause', 'resume', 'publish-now'],
          type: 'string',
        },
        confirmed: confirmedSchema,
        releaseId: { type: 'string' },
        scheduledDate: {
          description:
            'Only with action=reopen: ISO 8601 time in the future to schedule the reopened post at. Omit to reopen it as a draft.',
          type: 'string',
        },
      },
      required: ['releaseId', 'action'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'List a brand connected publishing channels with credential ID, schedulability, health, and diagnostics. Read-only; check before scheduling.',
    name: 'get_brand_publishing_readiness',
    parameters: {
      properties: {
        brandId: {
          description: 'Brand ID whose connected channels should be checked',
          type: 'string',
        },
      },
      required: ['brandId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Search the music catalog a Reel can carry, through one connected Instagram account (credentialId from check_channel(action=readiness)). Returns id, title, artist, durationMs and a preview link; a blank query returns trending tracks. Only music Instagram authorises for third-party use is returned, and brand-use licensing is not confirmed. Attach a track by setting audioId (id from this search) and optional audioVolume and videoVolume (1 to 100) in the settings of an Instagram target whose placement is reel. Read-only.',
    name: 'search_instagram_music',
    parameters: {
      properties: {
        audioType: {
          description: 'music (default) or original_sound',
          enum: ['music', 'original_sound'],
          type: 'string',
        },
        credentialId: {
          description: 'Instagram credential ID that searches the catalog',
          type: 'string',
        },
        query: {
          description: 'Search words; omit for trending audio',
          type: 'string',
        },
      },
      required: ['credentialId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Scheduler channel capabilities: caption limits, media rules, publish modes, required settings, status. Pass platform for one channel; omit it to list every channel. Read-only.',
    name: 'get_scheduler_capabilities',
    parameters: SCHEDULER_CAPABILITIES_PARAMETERS,
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Validate a proposed target against the channel-capability contract; returns errors/warnings/validationState. Read-only.',
    name: 'validate_scheduler_target',
    parameters: SCHEDULER_VALIDATE_PARAMETERS,
    requiredRole: 'user',
  },
];
