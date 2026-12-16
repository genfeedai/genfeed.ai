import { CONTENT_LANGUAGES } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { ENHANCE_PROMPT_CREDIT_COST } from '@genfeedai/contracts/constants/tool-credit.constant';
import { TURBO_RUN_CAPTION_BASE_CREDITS } from '@genfeedai/contracts/constants/turbo-run-pricing.constant';
import type { SourceTool } from '../../interfaces/source-tool.interface';
import {
  MEDIA_TRANSFORM_OPERATIONS,
  MEDIA_VIDEO_UPSCALE_RESOLUTIONS,
} from '../media-transform';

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
          enum: ['image', 'image-edit', 'video', 'voice', 'music'],
          description:
            'Limit models to this type and return a credit estimate and balance. Omit to list every callable image, image-edit, video, voice and music model and read settings only.',
        },
        brandId: {
          type: 'string',
          description: 'Brand whose settings overrides to read.',
        },
        modelKey: {
          type: 'string',
          description:
            'Cost only. Exact models key for this type. Omit or pass Auto: the router picks the model and the estimate prices it (image and video need prompt); music quotes the registry default. An unknown alias returns MODEL_UNAVAILABLE.',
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
        isAudioEnabled: {
          type: 'boolean',
          description:
            'Cost only, video. Price the clip with audio on; defaults to off, as Studio submits it.',
        },
      },
    },
  },
  {
    mcpDescription:
      "Transform existing media; fields for other operations reject. edit: exact instruction on primary Library imageId; original unchanged. Never enhance/rewrite instructions. Ordered references: Ideogram max 4, FLUX.3 max 9. FLUX.3: one output, resolution/aspectRatio, no mask/seed. Mask must match primary dimensions; black changes, white stays. Uses image-editing default, never generation model. reframe: re-crop ratio. upscale: increase image resolution from imageUrl, or upscale a finished Library video with videoId (async: poll check_job; model, targetResolution and targetFps apply to video only). upscale_quote: free; read the credits a video upscale will cost before spending them. merge: join 2+ videos with transitions/captions/resize/mute/music; isBeatSyncEnabled trims clips so cuts land on music beats; brand end card appended automatically when on; zoomEaseCurve/zoomConfigs slideshow zoom rejects before starting. translate: dub a finished Library videoId into languages with the speaker's voice; one new video per language (async: poll check_job), charged per second of video per language. edit/reframe/upscale spend via shared generation settlement; local merge is free; upscale_quote is free. digital_twin: train a twin (avatar plus cloned voice) from videoId, the caller's own 15 s-10 min Library recording of themselves or an authorized guest (subject external requires name and hasSubjectPermission true), in the organization's own HeyGen account; no Genfeed credits. Result has consentUrl: the person on camera records consent there. Not ready until get_assets type digital_twin reports READY; same videoId returns the same twin. digital_twin_consent: fresh 24-hour consent link for twinId after expiry or rejection.",
    name: 'transform_media',
    description:
      "Change existing media or join clips. operation edit: apply an exact instruction to a Library image (the original stays unchanged; imageId is the primary source, references adds up to four ordered images for Ideogram or nine for FLUX.3; FLUX.3 supports one output, resolution and aspectRatio, with no mask or seed; optional maskId must match the primary dimensions, black changes and white stays; uses the image-editing category default, never the generation model; do not enhance or rewrite the instruction). operation reframe: re-crop an image to a new aspect ratio. operation upscale: upscale an image to higher resolution from its URL (imageUrl), or a finished Library video from its id (videoId; Topaz 720p, 1080p or 4k, ByteDance up to 4k; the new video renders asynchronously, poll check_job; model, targetResolution and targetFps apply only to video). Quote a video upscale first: operation upscale_quote with the same videoId, model, targetResolution and targetFps returns the credits the upscale will cost, priced exactly like the charge, and spends nothing. operation merge: join two or more existing videos into one clip with transitions, captions, resizing, mute and background music (with music, isBeatSyncEnabled trims each clip so every cut lands on a beat; the brand end card, when the brand has one switched on, is appended automatically); slideshow zoom (zoomEaseCurve and zoomConfigs) is not supported and is rejected before any merge starts. operation translate: dub a finished Library video (videoId) into one or more languages through HeyGen, keeping the speaker's voice and matching the lips. Each language becomes its own new Library video and is charged per second of the source, or runs on the organization's own HeyGen key; the original stays unchanged. Renders asynchronously, poll check_job for each returned id. The result lists languages that did not start in notStarted. Each field lists the operations it applies to; a field for another operation is rejected. Edit, reframe and upscale spend credits through the shared generation settlement; merge runs locally and is free, and so is upscale_quote. operation digital_twin: start training a digital twin (avatar plus cloned voice) from videoId, the caller's own private Library recording of themselves or an authorized guest (subject external requires name and hasSubjectPermission true) (an uploaded or recorded Library video; 15 s to 10 min, one person facing the camera, clear speech). The twin is made in the organization's own connected HeyGen account, never a platform account; it costs no Genfeed credits, and HeyGen bills its own account. The result includes a consentUrl: the person on camera must open it and record a consent statement on HeyGen's page before the twin can be used. Give them the link, and say plainly that the twin is not ready until HeyGen reports status READY; check with get_assets type digital_twin. Starting again from the same videoId returns the same twin. operation digital_twin_consent: a fresh consent link for twinId, when the last one expired (links last 24 hours) or HeyGen declined the consent.",
    creditCost: 0,
    requiredRole: 'user',
    parameters: {
      type: 'object',
      required: ['operation'],
      additionalProperties: false,
      properties: {
        operation: {
          type: 'string',
          enum: [...MEDIA_TRANSFORM_OPERATIONS],
          description:
            'SAM 3 segment_image (imageId) or segment_video (videoId) tracks a prompt, pointPrompts or boxPrompts. Mirelo video_sfx generates frame-synchronized sound effects from videoId. These send Library media to fal. Use maximumCredits: 0 to quote Genfeed billing, then pass the approved ceiling. Omit only for connected fal billing. Poll check_job action job with jobId. transform_status only reads a job.',
        },
        brandId: {
          type: 'string',
          description:
            'All operations. Brand scope; must match the thread brand.',
        },
        maximumCredits: {
          type: 'integer',
          minimum: 0,
          description:
            'segment_image, segment_video, video_sfx. Zero quotes without submitting. A positive ceiling approves Genfeed credits on queue acceptance. Omit to use the connected fal key.',
        },
        pointPrompts: {
          type: 'array',
          maxItems: 32,
          description:
            'segment_image, segment_video. SAM 3 source pixels, including video. Label 1 selects, 0 excludes. Same objectId refines one object.',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['x', 'y'],
            properties: {
              x: { type: 'integer', minimum: 0 },
              y: { type: 'integer', minimum: 0 },
              label: { type: 'integer', minimum: 0, maximum: 1 },
              objectId: { type: 'integer', minimum: 0 },
            },
          },
        },
        boxPrompts: {
          type: 'array',
          maxItems: 32,
          description:
            'segment_image, segment_video. SAM 3 source pixel boxes from top left to bottom right.',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['xMin', 'yMin', 'xMax', 'yMax'],
            properties: {
              xMin: { type: 'integer', minimum: 0 },
              yMin: { type: 'integer', minimum: 0 },
              xMax: { type: 'integer', minimum: 1 },
              yMax: { type: 'integer', minimum: 1 },
              objectId: { type: 'integer', minimum: 0 },
            },
          },
        },
        applyMask: {
          type: 'boolean',
          description:
            'segment_image, segment_video. SAM 3 true (default) for cutout, false for mask.',
        },
        soundDuration: {
          type: 'number',
          minimum: 1,
          maximum: 600,
          description:
            'video_sfx. Seconds, default 10, capped at video length.',
        },
        jobId: {
          type: 'string',
          description:
            'transform_status.  Use check_job with the returned jobId.',
        },
        imageId: {
          type: 'string',
          description:
            'segment_image, edit, reframe. ID of the existing Library image to transform.',
        },
        imageUrl: {
          type: 'string',
          description:
            'upscale. URL of the image to upscale. Give imageUrl or videoId, not both.',
        },
        targetResolution: {
          type: 'string',
          enum: [...MEDIA_VIDEO_UPSCALE_RESOLUTIONS],
          description:
            'upscale, upscale_quote. With videoId, the output resolution; default 1080p. Topaz supports 720p, 1080p and 4k; 2k is ByteDance only.',
        },
        targetFps: {
          type: 'integer',
          minimum: 15,
          maximum: 120,
          description:
            'upscale, upscale_quote. With videoId, the output frames per second; default 30. Topaz takes 15 to 60; ByteDance takes 24, 30, 60 or 120.',
        },
        prompt: {
          type: 'string',
          minLength: 1,
          maxLength: 20000,
          description:
            'edit, segment_image, segment_video, video_sfx. Required instruction for edit. Optional SAM 3 subject or video_sfx direction.',
        },
        model: {
          type: 'string',
          description:
            'edit. Exact image-edit key from get_generation_options models. Omit for the image-editing category default. upscale (with videoId) and upscale_quote: a video-upscale model key from get_generation_options; omit for the default.',
        },
        references: {
          type: 'array',
          maxItems: 9,
          uniqueItems: true,
          items: { type: 'string' },
          description: 'edit. Extra ordered reference image IDs.',
        },
        resolution: {
          type: 'string',
          enum: ['768sq', '1k', '1.5k', '2k', '4k'],
          description: 'edit. FLUX.3 only; default 1k.',
        },
        aspectRatio: {
          type: 'string',
          description:
            'edit: FLUX.3 only; auto matches the first source aspect ratio. reframe: target ratio, one of 1:1, 16:9, 9:16, 4:3, 3:4 (default 1:1).',
        },
        maskId: {
          type: 'string',
          description:
            'edit. Mask image ID matching the primary dimensions: black changes, white stays.',
        },
        size: {
          type: 'string',
          enum: [
            'source',
            '1024x1024',
            '1280x896',
            '896x1280',
            '1344x768',
            '768x1344',
            '1536x640',
            '640x1536',
          ],
          description: 'edit. Output size.',
        },
        outputs: {
          type: 'integer',
          minimum: 1,
          maximum: 8,
          description: 'edit. Number of outputs.',
        },
        seed: {
          type: 'integer',
          minimum: 0,
          maximum: 2147483647,
          description: 'edit. Deterministic seed.',
        },
        languages: {
          type: 'array',
          minItems: 1,
          uniqueItems: true,
          items: { type: 'string', enum: [...CONTENT_LANGUAGES] },
          description:
            'translate. Languages to dub into, as ISO 639-1 codes. Required for translate.',
        },
        ids: {
          type: 'array',
          minItems: 2,
          items: { type: 'string' },
          description:
            'merge. Ordered video ingredient ids to join (at least two). Required for merge.',
        },
        isBeatSyncEnabled: {
          type: 'boolean',
          description:
            'merge. Trim each clip so the cuts land on the beat of the music. Needs music and no transition; if the music has no steady beat the clips are joined as they are.',
        },
        beatSyncCutStrategy: {
          type: 'string',
          enum: ['everyBeat', 'everyOtherBeat', 'downbeatsOnly'],
          description:
            'merge. Which beats a cut may land on when isBeatSyncEnabled is set. Defaults to everyBeat.',
        },
        isCaptionsEnabled: {
          type: 'boolean',
          description:
            'merge. Burn transcribed captions into the merged video.',
        },
        isMuteVideoAudio: {
          type: 'boolean',
          description: 'merge. Mute the original audio from the source clips.',
        },
        isResizeEnabled: {
          type: 'boolean',
          description:
            'merge. Fit the joined video to portrait 1080x1920 after merge.',
        },
        music: {
          type: 'string',
          description:
            'merge. Music ingredient id to lay under the merged video.',
        },
        musicVolume: {
          type: 'number',
          minimum: 0,
          maximum: 100,
          description: 'merge. Background music volume from 0 to 100.',
        },
        transition: {
          type: 'string',
          enum: [
            'none',
            'fade',
            'dissolve',
            'wipeleft',
            'wiperight',
            'wipeup',
            'wipedown',
            'circleopen',
            'circleclose',
            'slideleft',
            'slideright',
          ],
          description:
            'merge. Transition between clips. Defaults to a cut when omitted.',
        },
        transitionDuration: {
          type: 'number',
          minimum: 0.1,
          maximum: 2,
          description: 'merge. Transition length in seconds (0.1-2).',
        },
        videoId: {
          type: 'string',
          description:
            "segment_video, video_sfx require a Library video id. digital_twin. Library video id of the caller's own recording of themselves or an authorized guest (subject external requires name and hasSubjectPermission true) (from get_assets type video). Required for digital_twin. upscale (instead of imageUrl) and upscale_quote: Library video id of a finished video to upscale (from get_assets type video). Required for upscale_quote. translate. Library video id of the finished video to dub (from get_assets type video). Required for translate.",
        },
        name: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description:
            'digital_twin. Name for the twin, for example the person\'s name. Defaults to "My digital twin".',
        },
        subject: {
          type: 'string',
          enum: ['self', 'external'],
          description:
            'digital_twin. Defaults to self. For another person use external, supply their name and confirm permission.',
        },
        hasSubjectPermission: {
          type: 'boolean',
          description:
            'digital_twin. Set true only when the caller explicitly confirms permission to upload the recording and clone the other person’s face and voice. The subject still records their own consent.',
        },
        isRecordingKept: {
          type: 'boolean',
          description:
            'digital_twin. Keep the recording in the Library once HeyGen has it. Off by default: footage of a face and voice is deleted when no longer needed.',
        },
        twinId: {
          type: 'string',
          description:
            'digital_twin_consent. Twin id from transform_media digital_twin or get_assets type digital_twin. Required for digital_twin_consent.',
        },
      },
    },
  },
  {
    mcpDescription:
      'Set organization/brand prompt enhancement; null restores inheritance. MCP brandId selects brand scope; threaded Agent brandId must match validated thread brand. Pricing unchanged. Also sets the brand default voice: defaultVoice (brand scope) takes voiceId for a saved voice, or externalVoiceId to first save a voice from the connected ElevenLabs account as an organization-owned reference; it never uses a platform account. defaultAvatar (brand scope) makes a READY digital twin from get_assets type digital_twin the brand default avatar and, unless isTwinVoiceUsed is false, its HeyGen voice the brand default voice; generate type avatar then renders with it. A twin that is not READY is refused.',
    name: 'set_generation_settings',
    description:
      'Set organization or brand prompt enhancement. Use null to restore inheritance. Threaded Agent calls use the validated current thread brand; brandId must match it. In threadless MCP calls, brandId selects the brand scope. Generation pricing is unchanged. Also sets the brand default voice: defaultVoice (brand scope) takes voiceId for a saved voice, or externalVoiceId to first save a voice from the connected ElevenLabs account as an organization-owned reference; it never uses a platform account. defaultAvatar (brand scope) makes a READY digital twin from get_assets type digital_twin the brand default avatar and, unless isTwinVoiceUsed is false, its HeyGen voice the brand default voice; generate type avatar then renders with it. A twin that is not READY is refused.',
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
