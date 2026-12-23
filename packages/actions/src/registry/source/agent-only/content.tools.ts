import {
  REPLY_POST_MAX_INPUT_LENGTH,
  REPLY_VARIANT_TONES,
  REPLY_VARIANTS_DEFAULT,
  REPLY_VARIANTS_MAX,
  TEXT_ACTION_MAX_INPUT_LENGTH,
  TEXT_ACTION_MODES,
} from '@genfeedai/contracts/constants/text-action.constant';
import { GENERATE_CONTENT_TEXT_CREDITS } from '@genfeedai/contracts/constants/tool-credit.constant';
import type { SourceTool } from '../../../interfaces/source-tool.interface';

export const AGENT_CONTENT_TOOLS: SourceTool[] = [
  {
    name: 'track_post_link',
    description:
      'Import an already published X or YouTube post by URL and track analytics when its author matches a connected account. LinkedIn share or ugcPost links can track a recent post verified on a connected member account with analytics permission. Other LinkedIn links are saved without metrics. This never publishes content.',
    mcpDescription:
      'Import an already published X post by URL and track analytics when its author matches a connected account. LinkedIn share or ugcPost links can track a recent post verified on a connected member account with analytics permission. Other LinkedIn links are saved without metrics. This never publishes content.',
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['brandId', 'url'],
      properties: {
        brandId: { type: 'string', minLength: 1 },
        url: { type: 'string', minLength: 1, maxLength: 2048 },
        title: {
          type: 'string',
          maxLength: 10000,
          description: 'Optional label for LinkedIn links only',
        },
        publishedAt: {
          type: 'string',
          format: 'date-time',
          description:
            'Optional LinkedIn publication date when the URL does not encode one',
        },
      },
    },
  },
  {
    name: 'link_external_publication_credential',
    description:
      'Link an already recorded own publication to its matching connected account for analytics. This never publishes or schedules content.',
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['brandId', 'postId', 'credentialId'],
      properties: {
        brandId: { type: 'string', minLength: 1 },
        postId: { type: 'string', minLength: 1 },
        credentialId: { type: 'string', minLength: 1 },
      },
    },
  },
  {
    name: 'record_external_publication',
    description:
      'Record a user’s reported already successful own publication. This never publishes, schedules or verifies provider success. Supply either its true publication permalink in url, or for a reply only its observed externalId and parent contextUrl with url omitted.',
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: [
        'brandId',
        'platform',
        'publicationKind',
        'description',
        'publicationDate',
      ],
      properties: {
        brandId: { type: 'string', minLength: 1 },
        platform: {
          type: 'string',
          enum: [
            'twitter',
            'linkedin',
            'reddit',
            'youtube',
            'instagram',
            'facebook',
            'tiktok',
          ],
        },
        publicationKind: { type: 'string', enum: ['post', 'reply'] },
        observedVisibility: {
          type: 'string',
          enum: ['public', 'private', 'unlisted', 'unknown'],
          description:
            'Reported provider audience evidence; omit or use unknown when unavailable. Never infer public from a permalink.',
        },
        url: { type: 'string', minLength: 1, maxLength: 2048 },
        contextUrl: { type: 'string', minLength: 1, maxLength: 2048 },
        externalId: { type: 'string', minLength: 1, maxLength: 256 },
        description: {
          type: 'string',
          maxLength: 1048576,
          description:
            'Complete reported publication text, at most 1048576 UTF-8 bytes. Never truncated.',
        },
        publicationDate: {
          type: 'string',
          format: 'date-time',
          description:
            'Strict ISO datetime of the observed publication; at most five minutes in the future.',
        },
        author: {
          type: 'object',
          additionalProperties: false,
          properties: {
            externalId: { type: 'string', minLength: 1, maxLength: 256 },
            handle: { type: 'string', minLength: 1, maxLength: 256 },
          },
        },
      },
    },
  },
  {
    creditCost: GENERATE_CONTENT_TEXT_CREDITS,
    description:
      'Generate content for a topic or brief. Social types (caption, post, thread, article_outline) return ready-to-publish text written in the brand voice, with a brand receipt (receiptId) and hashtags, and are not scheduled or published; the exact text is kept on that receipt; use platform linkedin for LinkedIn posts and variationsCount for alternatives. type script returns a long-form video script written against the composed brand brief (voice, guardrails, criteria), not saved or published; save it as a script work object. type newsletter creates a saved newsletter draft. type article (or x-article) generates and saves an article draft with an id, ready to review and publish. Each field lists the types it applies to.',
    mcpDescription:
      'Generate brand-voice text from a topic or brief. Social types caption/post/thread/article_outline each save a draft for review and return postId, content, hashtags and receiptId. To add Library media, pass that postId, the same brandId, and mediaUrls to create_post. script returns an unsaved long-form script written against the brand brief. linkedin platform targets LinkedIn; variationsCount adds alternatives. newsletter saves a newsletter draft; article/x-article saves an article draft with id. Fields are type-specific.',
    name: 'generate_content',
    parameters: {
      properties: {
        brandId: {
          description: 'All types. Brand ID to use for tone and voice',
          type: 'string',
        },
        knowledgePurposes: {
          description:
            'Social types. Only together with knowledgeSourceIds: a receipt-backed draft cannot be grounded on purposes alone (BRAND_TRUTH, INSPIRATION, RESEARCH)',
          items: {
            enum: ['BRAND_TRUTH', 'INSPIRATION', 'RESEARCH'],
            type: 'string',
          },
          type: 'array',
        },
        knowledgeSourceIds: {
          description:
            'Social types. Ground the content on these saved Knowledge source ids only; the brand receipt records them',
          items: { type: 'string' },
          type: 'array',
        },
        durationSeconds: {
          description: 'script. Target spoken length in seconds',
          minimum: 1,
          type: 'number',
        },
        keywords: {
          description: 'article, x-article. SEO keywords to include',
          items: { type: 'string' },
          type: 'array',
        },
        length: {
          description:
            'article. Article length, folded into the generation prompt',
          enum: ['short', 'medium', 'long'],
          type: 'string',
        },
        platform: {
          description: 'Social types. Target social platform',
          enum: [
            'instagram',
            'twitter',
            'linkedin',
            'tiktok',
            'youtube',
            'facebook',
            'newsletter',
          ],
          type: 'string',
        },
        targetAudience: {
          description:
            'article. Target audience, folded into the generation prompt',
          type: 'string',
        },
        tone: {
          description:
            'article, x-article. Writing tone, for example professional, casual, humorous, technical or storytelling',
          type: 'string',
        },
        topic: {
          description:
            'All types. Topic or brief for the content (at most 500 characters for article and x-article)',
          type: 'string',
        },
        type: {
          description: 'Type of content to generate',
          enum: [
            'caption',
            'post',
            'article_outline',
            'thread',
            'script',
            'newsletter',
            'article',
            'x-article',
          ],
          type: 'string',
        },
        variationsCount: {
          description:
            'Social types. Number of variations to generate (1-5, default 1)',
          maximum: 5,
          minimum: 1,
          type: 'number',
        },
      },
      required: ['topic', 'type'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: GENERATE_CONTENT_TEXT_CREDITS,
    description:
      'Proofread or rewrite a draft the user already wrote and return the edited text. proofread fixes spelling and grammar only and keeps the meaning, tone, @mentions, #hashtags and links. rewrite applies the brand voice within the platform length limit; a brand with no approved voice is rewritten without voice context and the result says how to define one. requestKey (a UUID per user request) makes a repeat return the first result without a new charge. Nothing is written to a composer or published.',
    name: 'refine_text',
    parameters: {
      properties: {
        brandId: {
          description:
            'Brand whose voice applies. Authorized server-side against the caller.',
          type: 'string',
        },
        mode: {
          description: 'proofread keeps the wording; rewrite uses the voice',
          enum: [...TEXT_ACTION_MODES],
          type: 'string',
        },
        platform: {
          description: 'Platform the text will be posted on',
          enum: [
            'twitter',
            'linkedin',
            'reddit',
            'facebook',
            'instagram',
            'tiktok',
            'youtube',
          ],
          type: 'string',
        },
        requestKey: {
          description: 'UUID identifying this user request, for idempotency',
          format: 'uuid',
          type: 'string',
        },
        text: {
          description: 'The draft to edit',
          maxLength: TEXT_ACTION_MAX_INPUT_LENGTH,
          minLength: 1,
          type: 'string',
        },
      },
      required: ['mode', 'platform', 'requestKey', 'text'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: GENERATE_CONTENT_TEXT_CREDITS,
    description:
      "Write distinct reply options to a post the user is reading, for one platform and one tone, in the brand voice and inside that platform's comment length limit. Returns the variants as text only; nothing is posted or typed into a composer. A brand with no approved voice gets replies written without voice context and a hint on defining one. requestKey (a UUID per user request) makes a repeat return the first result without a new charge.",
    name: 'generate_reply_variants',
    parameters: {
      properties: {
        brandId: {
          description:
            'Brand whose voice applies. Authorized server-side against the caller.',
          type: 'string',
        },
        platform: {
          description: 'Platform the reply will be posted on',
          enum: [
            'twitter',
            'linkedin',
            'reddit',
            'facebook',
            'instagram',
            'tiktok',
            'youtube',
          ],
          type: 'string',
        },
        postAuthor: {
          description:
            'Name or handle of the author of the post being answered',
          maxLength: 200,
          type: 'string',
        },
        postContent: {
          description: 'Text of the post being answered',
          maxLength: REPLY_POST_MAX_INPUT_LENGTH,
          minLength: 1,
          type: 'string',
        },
        requestKey: {
          description: 'UUID identifying this user request, for idempotency',
          format: 'uuid',
          type: 'string',
        },
        tone: {
          description:
            'How the replies take the post: agree, challenge respectfully, add value, funny or professional',
          enum: [...REPLY_VARIANT_TONES],
          type: 'string',
        },
        variants: {
          description: `Number of distinct replies to return (1-${REPLY_VARIANTS_MAX}, default ${REPLY_VARIANTS_DEFAULT})`,
          maximum: REPLY_VARIANTS_MAX,
          minimum: 1,
          type: 'integer',
        },
      },
      required: ['platform', 'postContent', 'requestKey', 'tone'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 1,
    description:
      'Schedule an existing draft post for a specific date and time.',
    name: 'schedule_post',
    parameters: {
      properties: {
        postId: {
          description: 'ID of the post to schedule',
          type: 'string',
        },
        scheduledAt: {
          description: 'ISO 8601 datetime string for when to publish',
          type: 'string',
        },
      },
      required: ['postId', 'scheduledAt'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 5,
    description:
      'Generate a full month of content (30 days) for a brand. Creates a content plan with a mix of tweets, images, and videos, then executes it. Requires credits.',
    name: 'generate_monthly_content',
    parameters: {
      properties: {
        brandId: {
          description: 'Brand ID to generate content for',
          type: 'string',
        },
        platforms: {
          description: 'Target platforms for content',
          items: { type: 'string' },
          type: 'array',
        },
      },
      required: ['brandId', 'platforms'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Spawn a specialized sub-agent to create a specific type of content. Use for video, image, article, or tweet/thread creation. The sub-agent inherits brand context and applies platform-specific expertise and tools. Sub-agent charges its own credits for content it generates.',
    name: 'spawn_content_agent',
    parameters: {
      properties: {
        agentType: {
          description:
            'Type of content specialist to spawn. x_content for tweets/threads, image_creator for images/carousels, video_creator for short-form video, ai_avatar for AI avatar videos, article_writer for long-form articles/blog posts.',
          enum: [
            'x_content',
            'image_creator',
            'video_creator',
            'ai_avatar',
            'article_writer',
          ],
          type: 'string',
        },
        credentialId: {
          description:
            'Target social account credential ID. Provides the sub-agent with account-specific context (handle, platform, audience).',
          type: 'string',
        },
        creditBudget: {
          description:
            'Credits to give the sub-agent from this run’s own budget. Only applies when this run has a budget; never more than is left of it. Defaults to an even share. What the sub-agent does not use cannot be used again in this run.',
          type: 'number',
        },
        task: {
          description:
            'Detailed content brief for the sub-agent. Include topic, tone, format, and any specific requirements.',
          type: 'string',
        },
      },
      required: ['agentType', 'task'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Rate content quality from 1-10 and return actionable feedback and improvement suggestions.',
    name: 'rate_content',
    parameters: {
      properties: {
        contentId: {
          description: 'ID of the content item to rate',
          type: 'string',
        },
        contentType: {
          description: 'Type of content to rate',
          enum: ['image', 'video', 'post'],
          type: 'string',
        },
        context: {
          description:
            'Optional context for scoring criteria, campaign goals, or audience',
          type: 'string',
        },
      },
      required: ['contentId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Score a piece of content (article or post) for SEO against a 7-dimension rubric. Returns a 0-100 score, per-dimension breakdown, and prioritized improvement suggestions. Persists the result on the entity.',
    name: 'score_seo',
    parameters: {
      properties: {
        contentId: {
          description: 'ID of the article or post to score',
          type: 'string',
        },
        contentType: {
          description: 'Type of content to score (defaults to article)',
          enum: ['article', 'post'],
          type: 'string',
        },
        targetKeyword: {
          description:
            'Optional primary keyword to audit placement against (title, slug, meta, headings, density)',
          type: 'string',
        },
      },
      required: ['contentId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
