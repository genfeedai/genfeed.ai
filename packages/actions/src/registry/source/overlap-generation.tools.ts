import { ENHANCE_PROMPT_CREDIT_COST } from '@genfeedai/contracts/constants/tool-credit.constant';
import { TURBO_RUN_CAPTION_BASE_CREDITS } from '@genfeedai/contracts/constants/turbo-run-pricing.constant';
import type { SourceTool } from '../../interfaces/source-tool.interface';
import { TRANSFORM_MEDIA_TOOL } from './transform-media.tool';

/**
 * Turbo run definition split out of `overlap.tools.ts` to keep that
 * module under the per-file line budget (`source-tools.test.ts`). Its Agent/MCP
 * availability is declared only in `curated-actions.catalog.ts`.
 */
export const OVERLAP_GENERATION_TOOLS: SourceTool[] = [
  {
    mcpDescription:
      'Preview Studio/Agent media enhancement with effective organization/brand settings and pack metadata. Costs 1 credit; no media generation. Reuse the returned prompt with harness:false to preserve it. Model compilation may add format instructions; show the final submitted prompt from the generation receipt.',
    name: 'enhance_prompt',
    description:
      'Preview a media prompt using the same Enhance implementation as Studio and Agent, with effective organization/brand settings and contributing pack metadata. Costs 1 credit; does not generate media. To generate the reviewed prompt unchanged, pass the returned prompt with harness:false. Model compilation during normal generation may add format-specific instructions; the generation receipt records the final submitted prompt.',
    creditCost: ENHANCE_PROMPT_CREDIT_COST,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['prompt', 'contentType'],
      properties: {
        requestedSkillSlugs: {
          description:
            'Explicit skill selections for this generation; additive to brand guidance.',
          type: 'array',
          maxItems: 8,
          items: {
            type: 'string',
            minLength: 1,
            maxLength: 160,
            pattern: '^[a-zA-Z0-9][a-zA-Z0-9-]*$',
          },
        },

        prompt: { type: 'string' },
        contentType: { type: 'string', enum: ['image', 'video'] },
        brandId: { type: 'string' },
        model: { type: 'string' },
        harness: { type: 'boolean' },
      },
    },
  },
  {
    mcpDescription:
      "Free/read-only callable model catalog and effective image/video enhancement settings. Use image/video/music model keys as generate.model, image-edit keys as transform_media.model; voice uses voiceId. With type, return Studio credit estimate and organization balance; never charges, reprices or authorizes generation. Omitted modelKey: the estimate prices the brand or organization default model. With none saved, or Auto, the router picks; image/video then need prompt, as the router ranks on it. Either way modelKey and isAutoPick are returned. Music Auto quotes the registry default. Voice needs text and voiceId and is priced per character; billingMode byok means your own provider key pays and credits is 0. Unsupported/missing/unpriced estimates: unavailable with a reason, credits null. Unreadable wallet: balance null; 0 means empty. MCP brandId selects settings scope; threaded Agent brandId must match its validated thread brand. With type voice, voices lists the organization's saved personal voices (id, name, provider, previewUrl, isBrandDefault) and hasConnectedAccount says whether a personal ElevenLabs account is connected; browse that account with get_assets type voice source account.",
    name: 'get_generation_options',
    description:
      "Read what generation can do right now, for free and without paid confirmation. models is always returned: this account's callable catalog. Pass an image, video or music models key as generate.model, and an image-edit key as transform_media.model. Voice rows are not generate.model; voice generation uses voiceId. settings is the effective image/video prompt enhancement with organization or brand overrides, always returned. cost is the Studio credit estimate and organization balance, only when type is given. Returns the same catalog estimate the Generate composer shows and the same Genfeed balance as the credits bar. Does not charge credits, change a price, or authorize a generation. Omit modelKey and the estimate prices the default model saved for the brand or organization, the one this request would run on. With none saved, or when you pass Auto, the router picks the model and the estimate prices that pick; image and video then need prompt, because the router ranks models on it (image-edit needs none). Either way the estimate returns that modelKey and isAutoPick true. Music Auto quotes the registry music default. Voice is priced per character from text and voiceId, with the saved voice model or else the one the router picks for the voice; billingMode byok means the organization's own provider key pays, so credits is 0. Unsupported, missing or unpriced models return estimate status unavailable with a reason and credits null. balance is null when the wallet cannot be read; a numeric 0 is a real empty balance. Threaded Agent calls use the validated current thread brand; brandId must match it. In threadless MCP calls, brandId selects the brand scope for settings. With type voice, voices lists the organization's saved personal voices (id, name, provider, previewUrl, isBrandDefault) and hasConnectedAccount says whether a personal ElevenLabs account is connected; browse that account with get_assets type voice source account.",
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        type: {
          type: 'string',
          enum: ['image', 'image-edit', 'video', 'voice', 'music', 'avatar'],
          description:
            'For avatar, supply an exact HeyGen Avatar 6 or Turbo modelKey and audio duration in seconds for one render (1080p or 2k). Otherwise limit models to this type and return a credit estimate and balance. Omit to list every callable image, image-edit, video, voice and music model and read settings only.',
        },
        brandId: {
          type: 'string',
          description: 'Brand whose settings overrides to read.',
        },
        modelKey: {
          type: 'string',
          description:
            'For avatar use heygen/heygen-avatar-6 or heygen/heygen-avatar-6-turbo. Cost only. Exact models key for this type. Omit or pass Auto: the router picks the model and the estimate prices it (image and video need prompt); music quotes the registry default. An unknown alias returns MODEL_UNAVAILABLE.',
        },
        prompt: {
          type: 'string',
          description:
            'Cost only, image and video with Auto. The prompt the router picks the model from; ignored when modelKey is named.',
        },
        text: {
          type: 'string',
          description:
            'Cost only, voice. The text to speak; speech is priced per character.',
        },
        voiceId: {
          type: 'string',
          description:
            'Cost only, voice. The voice to speak with, as generate takes it.',
        },
        aspectRatio: { type: 'string', description: 'Cost only.' },
        resolution: { type: 'string', description: 'Cost only.' },
        duration: { type: 'number', description: 'Cost only, in seconds.' },
        outputs: { type: 'number', description: 'Cost only.' },
        speech: {
          type: 'string',
          description:
            'Cost only, video with Auto. The words spoken in the clip, as generate takes them in structuredPrompt.speech; the router then picks a model with sound.',
        },
        hasImageInput: {
          type: 'boolean',
          description:
            'Cost only, image and video with Auto. True when the request starts from an image; defaults to false.',
        },
        isAudioEnabled: {
          type: 'boolean',
          description:
            'Cost only, video. Price the clip with audio on; defaults to off, as Studio submits it. A model whose note says it always returns sound is priced with sound, and refuses false.',
        },
      },
    },
  },
  TRANSFORM_MEDIA_TOOL,
  {
    mcpDescription:
      'Set organization/brand prompt enhancement; null restores inheritance. MCP brandId selects brand scope; threaded Agent brandId must match validated thread brand. Pricing unchanged. Also sets the brand default voice: defaultVoice (brand scope) takes voiceId for a saved voice, or externalVoiceId to first save a voice from the connected ElevenLabs account as an organization-owned reference; it never uses a platform account. defaultAvatar (brand scope) makes a READY digital twin from get_assets type digital_twin the brand default avatar and, unless isTwinVoiceUsed is false, its HeyGen voice the brand default voice; avatar videos then render with it. A twin that is not READY is refused.',
    name: 'set_generation_settings',
    description:
      'Set organization or brand prompt enhancement. Use null to restore inheritance. Threaded Agent calls use the validated current thread brand; brandId must match it. In threadless MCP calls, brandId selects the brand scope. Generation pricing is unchanged. Also sets the brand default voice: defaultVoice (brand scope) takes voiceId for a saved voice, or externalVoiceId to first save a voice from the connected ElevenLabs account as an organization-owned reference; it never uses a platform account. defaultAvatar (brand scope) makes a READY digital twin from get_assets type digital_twin the brand default avatar and, unless isTwinVoiceUsed is false, its HeyGen voice the brand default voice; avatar videos then render with it. A twin that is not READY is refused.',
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['scope'],
      properties: {
        scope: { type: 'string', enum: ['organization', 'brand'] },
        brandId: { type: 'string' },
        isEnabled: {
          anyOf: [{ type: 'boolean' }, { type: 'null' }],
          description:
            'Prompt enhancement. Required unless defaultVoice or defaultAvatar is given.',
        },
        defaultVoice: {
          type: 'object',
          additionalProperties: false,
          description:
            'Brand scope only. Exactly one of voiceId or externalVoiceId.',
          properties: {
            voiceId: {
              type: 'string',
              description:
                'Saved voice id from get_assets type voice (source saved).',
            },
            externalVoiceId: {
              type: 'string',
              description:
                'ElevenLabs voice id from get_assets type voice source account. Saved to the organization first.',
            },
          },
        },
        defaultAvatar: {
          type: 'object',
          additionalProperties: false,
          required: ['twinId'],
          description:
            'Brand scope only. A READY digital twin becomes the brand default avatar.',
          properties: {
            twinId: {
              type: 'string',
              description: 'Twin id from get_assets type digital_twin.',
            },
            isTwinVoiceUsed: {
              type: 'boolean',
              description:
                "Also make the twin's HeyGen voice the brand default voice. Defaults to true.",
            },
          },
        },
      },
    },
  },
  {
    // Floor for preflight only. Real amount is format+model-aware and billed
    // dynamically in the handler (isBillingDelegated).
    creditCost: TURBO_RUN_CAPTION_BASE_CREDITS,
    description:
      'Generate a Turbo run of content (images, videos, carousels) for a brand. Specify count, platforms, and date range. Use handle param to resolve @username to a credential. Requires approval: the first call returns a credit estimate and nothing is spent until the run is approved. Returns a Turbo run ID for tracking. Credits scale by item format and caption model tier — not a flat fee.',
    mcpDescription:
      'Generate a branded Turbo run of images/videos/carousels using count, platforms and date range. handle resolves @username to a credential. Requires approval: first call estimates credits; spends only after approval. Returns tracking run ID. Pricing scales by format and caption model tier.',
    name: 'generate_turbo_content',
    parameters: {
      properties: {
        brandId: {
          description: 'Brand ID to generate content for',
          type: 'string',
        },
        contentMix: {
          description:
            'Content format distribution (e.g., { imagePercent: 60, videoPercent: 25, carouselPercent: 10, reelPercent: 5, storyPercent: 0 })',
          properties: {
            carouselPercent: { type: 'number' },
            imagePercent: { type: 'number' },
            reelPercent: { type: 'number' },
            storyPercent: { type: 'number' },
            videoPercent: { type: 'number' },
          },
          type: 'object',
        },
        count: {
          description: 'Number of content pieces to generate (1-100)',
          type: 'number',
        },
        dateRange: {
          description:
            'Scheduling window: dates or ISO 8601 timestamps with UTC offset (e.g., { start: "2026-02-10", end: "2026-02-17" } or { start: "2026-02-10T15:00:00+01:00", end: "2026-02-10T23:00:00+01:00" }). Items are spaced evenly across it, both ends inclusive.',
          properties: {
            end: { type: 'string' },
            start: { type: 'string' },
          },
          required: ['start', 'end'],
          type: 'object',
        },
        handle: {
          description:
            'Social media handle to resolve (e.g., "@example_person"). Will auto-resolve to brandId and credential.',
          type: 'string',
        },
        platforms: {
          description: 'Target platforms for content',
          items: { type: 'string' },
          type: 'array',
        },
        style: {
          description:
            'Style direction for generation (e.g., "lifestyle", "professional", "urban")',
          type: 'string',
        },
        topics: {
          description: 'Content topics or themes',
          items: { type: 'string' },
          type: 'array',
        },
      },
      required: ['count', 'platforms'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
