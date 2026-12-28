import {
  AGENT_VIDEO_PRESETS,
  MAX_AGENT_VIDEOS_PER_DAY,
} from '@genfeedai/contracts/constants';
import type { SourceTool } from '../../../interfaces/source-tool.interface';

const bool = { type: 'boolean' } as const;
const text = { type: 'string' } as const;

/**
 * Organization settings an owner or admin changes in Settings. Secrets stay
 * out on purpose (provider keys, the webhook endpoint and secret): a tool
 * result lands in a model transcript. Plan limits, release access and
 * onboarding state are not listed either; the API refuses them with its own
 * message if a call names them.
 */
export const MCP_OWNER_SETTINGS_TOOLS: SourceTool[] = [
  {
    name: 'manage_organization_settings',
    description:
      'Read or change the organization settings an owner or admin edits in Settings: MCP approvals, notification channels, watermark, generation and verification toggles, turning models on or off (modelChanges), default models, timezone, locale and daily publishing caps. read returns the stored settings. update changes only the fields sent and returns the stored settings; owners and admins only. The server keeps refusing plan limits, subscription tier, release access and onboarding state, and the tool adds no rule of its own. Provider keys and webhook secrets are never read or written here; those stay in the Genfeed app. Turning MCP approvals off (isMcpApprovalRequired false) changes nothing on the first call and returns what to confirm; after the person agrees in this conversation, repeat it with confirmed true.',
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['read', 'update'] },
        confirmed: {
          type: 'boolean',
          description:
            'For update only, when isMcpApprovalRequired is false. Set true only after the person has explicitly agreed, in this conversation, to let credit-spending MCP requests run without waiting in the approvals queue.',
        },
        settings: {
          type: 'object',
          description:
            'For update: the fields to change. Send only what changes.',
          properties: {
            agentReplyStyle: text,
            defaultCopywritingModel: text,
            defaultImageEditModel: text,
            defaultImageModel: text,
            defaultImageToVideoModel: text,
            defaultLocale: text,
            defaultModel: text,
            defaultModelReview: text,
            defaultModelUpdate: text,
            defaultMusicModel: text,
            defaultRewritingModel: text,
            defaultVideoModel: text,
            defaultVoiceModel: text,
            defaultVoiceProvider: text,
            modelChanges: {
              type: 'array',
              description:
                'Models to turn on or off, by model key from get_generation_catalog. Only the models named change. read returns the resulting available models as enabledModelIds.',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  isEnabled: bool,
                  modelKey: text,
                },
                required: ['modelKey', 'isEnabled'],
              },
            },
            isAutoEvaluateEnabled: bool,
            isBrandVisionChecksEnabled: bool,
            isBreakoutAutoPublishEnabled: bool,
            isBreakoutRepurposeDraftsEnabled: bool,
            isBreakoutResponsesEnabled: bool,
            isGenerateArticlesEnabled: bool,
            isGenerateImagesEnabled: bool,
            isGenerateMusicEnabled: bool,
            isGenerateVideosEnabled: bool,
            isLinkTrackingEnabled: bool,
            isMcpApprovalRequired: {
              ...bool,
              description:
                'Whether MCP requests that spend credits wait in the approvals queue. Turning it off needs confirmed true.',
            },
            isNotificationsDiscordEnabled: bool,
            isNotificationsEmailEnabled: bool,
            isNotificationsTelegramEnabled: bool,
            isVerifyIngredientEnabled: bool,
            isVerifyScriptEnabled: bool,
            isVerifyVideoEnabled: bool,
            isVoiceControlEnabled: bool,
            isWatermarkEnabled: bool,
            isWhitelabelEnabled: bool,
            quotaInstagram: { type: 'number' },
            quotaTiktok: { type: 'number' },
            quotaTwitter: { type: 'number' },
            quotaYoutube: { type: 'number' },
            timezone: text,
          },
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'manage_brand_settings',
    description:
      'Change the settings an owner or admin edits in Brand Settings, for one explicit brand: update changes the handle (slug), description, active state, public analytics and default image, video and music models; delete removes the brand. Name, voice, colors and fonts are the Brand Kit (manage_brand_kit), not this. Owners and admins only, inside the brand limit chosen at consent. delete changes nothing on the first call and returns what to confirm; after the person agrees in this conversation, repeat it with confirmed true. Moving a brand to another organization stays in the Genfeed app.',
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['update', 'delete'] },
        brandId: { type: 'string', description: 'The ID of the brand.' },
        confirmed: {
          type: 'boolean',
          description:
            'For delete only. Set true only after the person has explicitly agreed, in this conversation, to delete this brand.',
        },
        settings: {
          type: 'object',
          description:
            'For update: the fields to change. Send only what changes.',
          additionalProperties: false,
          properties: {
            defaultCopywritingModel: text,
            defaultImageEditModel: text,
            defaultImageModel: text,
            defaultImageToVideoModel: text,
            defaultMusicModel: text,
            defaultRewritingModel: text,
            defaultVideoModel: text,
            defaultVoiceModel: text,
            description: text,
            isActive: bool,
            isPublicAnalyticsEnabled: bool,
            slug: {
              ...text,
              description: 'The brand handle used in its public address.',
            },
          },
        },
      },
      required: ['action', 'brandId'],
    },
  },
  {
    name: 'manage_channel_settings',
    description:
      'Change the settings of one connected channel (a social account), by credentialId from get_context or check_channel: disconnect removes it from its brand (owner or admin, brand-settings:write, inside the brand limit chosen at consent; posts already published stay); post_spacing reads the recommended posting gap or sets minimumGapMinutes (0 disables warnings, reset restores the default). posting_times reads the preferred posting times, or replaces them when times is sent (the same route the app uses, so it needs a posting scope, not an owner). disconnect changes nothing on the first call: it returns the scheduled posts that would lose their channel, and after the person agrees in this conversation, repeat it with confirmed true. Tokens and secrets are never read or written here. Connecting a channel is connect_account or connect_oauth.',
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['disconnect', 'posting_times', 'post_spacing'],
        },
        minimumGapMinutes: {
          type: 'integer',
          minimum: 0,
          maximum: 1440,
          description:
            'For post_spacing, the minimum interval in minutes. Omit to read.',
        },
        reset: {
          type: 'boolean',
          description: 'For post_spacing, restore the platform default.',
        },
        confirmed: {
          type: 'boolean',
          description:
            'For disconnect only. Set true only after the person has explicitly agreed, in this conversation, to disconnect this channel.',
        },
        credentialId: {
          type: 'string',
          description: 'The ID of the connected channel.',
        },
        times: {
          type: 'array',
          description:
            'For posting_times: the full list that replaces the stored one (hour 0-23, minute 0-59, in the brand timezone). Omit to read. An empty list clears them.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              hour: { type: 'integer', minimum: 0, maximum: 23 },
              minute: { type: 'integer', minimum: 0, maximum: 59 },
            },
            required: ['hour', 'minute'],
          },
        },
      },
      required: ['action', 'credentialId'],
    },
  },
  {
    name: 'manage_content_agent',
    description:
      "Manage the content agents that work for a brand every day (owner or admin, brand-settings:write, inside the brand limit chosen at consent). list returns the brand's agents with every limit: posts per week and per day, how often they run, daily and weekly credits, channels, whether they may publish on their own, and the daily video plan. daily_videos changes the credits an agent may spend per day, how many videos it makes per day, or their style; the agent picks topics from the brand, its news and trends, and every video waits for review. pause stops an agent. Starting or raising daily spend changes nothing on the first call: it returns what to confirm, and after the person agrees in this conversation, repeat it with confirmed true. Creating an agent and resuming a paused one are done in the Genfeed app.",
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['list', 'daily_videos', 'pause'] },
        agentId: {
          type: 'string',
          description:
            'The ID of the content agent, from list. Required for daily_videos and pause.',
        },
        brandId: { type: 'string', description: 'The ID of the brand.' },
        confirmed: {
          type: 'boolean',
          description:
            'For daily_videos only. Set true only after the person has explicitly agreed, in this conversation, to this daily spend.',
        },
        dailyCreditBudget: {
          type: 'integer',
          minimum: 1,
          maximum: 100000,
          description:
            'For daily_videos: credits the agent may spend per day on everything it makes. 1 credit is $0.01.',
        },
        videoPreset: {
          type: 'string',
          enum: AGENT_VIDEO_PRESETS,
          description: 'For daily_videos: the style the videos follow.',
        },
        videosPerDay: {
          type: 'integer',
          minimum: 0,
          maximum: MAX_AGENT_VIDEOS_PER_DAY,
          description:
            'For daily_videos: videos to make per day. The agent then makes only videos. 0 turns daily videos off. A small budget makes fewer videos.',
        },
      },
      required: ['action', 'brandId'],
    },
  },
];
