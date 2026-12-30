import type { SourceTool } from '../../interfaces/source-tool.interface';
import {
  MEDIA_GENERATION_CREDIT_FLOORS,
  MEDIA_GENERATION_TYPES,
} from '../media-generation';
import { OVERLAP_GENERATION_TOOLS } from './overlap-generation.tools';
import { OVERLAP_KNOWLEDGE_TOOLS } from './overlap-knowledge.tools';
import { OVERLAP_LIBRARY_TOOLS } from './overlap-library.tools';
import { OVERLAP_NEWSLETTER_TOOLS } from './overlap-newsletter.tools';
import { OVERLAP_PUBLISHING_TOOLS } from './overlap-publishing.tools';
import { OVERLAP_QUERY_TOOLS } from './overlap-query.tools';
import { OVERLAP_WORKFLOW_TOOLS } from './overlap-workflow.tools';
import {
  AVATAR_INPUTS,
  AVATAR_MODEL_DESCRIPTION,
} from './schemas/avatar-inputs.schema';
import { PUBLISH_TARGET_SCHEMA } from './schemas/publish-target.schema';
import { WORKFLOW_CONTROL_TOOLS } from './workflow-control.tools';

// The workflow compiler validates each object branch independently. Keep the
// prompt branch in sync with the advertised fields without accepting narration.
function generationParameters(
  schema: SourceTool['parameters'],
): SourceTool['parameters'] {
  const { audioIngredientId, ...promptFields } = schema.properties;
  return {
    ...schema,
    required: ['type'],
    oneOf: [
      {
        type: 'object',
        additionalProperties: false,
        properties: promptFields,
        required: ['type', 'prompt'],
      },
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          type: { type: 'string', const: 'avatar' },
          brandId: schema.properties.brandId,
          aspectRatio: schema.properties.aspectRatio,
          model: schema.properties.model,
          photoIngredientId: schema.properties.photoIngredientId,
          motion: schema.properties.motion,
          audioIngredientId,
        },
        required: ['type', 'audioIngredientId'],
      },
    ],
  };
}

export const OVERLAP_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Create a post draft from supplied text for review. On MCP this never publishes or schedules: confirmed and existing-content publishing are rejected, and scheduledAt is ignored. Use create_scheduled_release for release drafts or confirmed scheduling. Existing-content publishing is available only in the Genfeed app.',
    mcpDescription:
      'Save a reviewable draft from text or media. Name the network it is written for in platform; the draft needs no account, the person picks it when they approve. To change a draft you already saved, pass its postId and the same brandId instead of saving again: content, title and platform replace the draft’s text, title and network, and mediaUrls replaces the ordered media (an empty list removes it). firstComment saves a first comment under the draft (Instagram hashtags go there, not in the caption); with postId it replaces the existing one. What you leave out stays as it is. A missing or foreign postId fails; it never makes a copy. This tool never publishes or schedules.',
    mcpHiddenParameters: [
      'caption',
      'channelCaptions',
      'confirmed',
      'contentId',
      'draftPostId',
      'ingredientId',
      'platforms',
      'postingSetId',
      'scheduledAt',
      'sourceActionId',
      'suggestTime',
      'targets',
      'textContent',
      'timezone',
    ],
    name: 'create_post',
    parameters: {
      properties: {
        brandId: {
          description:
            'Brand that owns this draft. Required over MCP when the organization has more than one brand: call get_brands and pass one of its ids. A call without it is rejected with the list of your brands.',
          type: 'string',
        },
        caption: {
          description: 'Caption override for the content item.',
          type: 'string',
        },
        channelCaptions: {
          description:
            'Copy written for each channel, in the brand voice. A channel without its own copy uses caption.',
          items: {
            properties: {
              caption: {
                description: 'The post text for this channel.',
                type: 'string',
              },
              platform: {
                description: 'Channel the copy is for, such as instagram.',
                type: 'string',
              },
            },
            required: ['platform', 'caption'],
            type: 'object',
          },
          type: 'array',
        },
        sourceActionId: {
          description:
            'Persisted confirmation token; authorization is verified against the trusted execution context.',
          type: 'string',
        },
        confirmed: {
          description:
            'Genfeed app publishing only. Rejected on MCP; use create_scheduled_release for confirmed scheduling.',
          type: 'boolean',
        },
        content: {
          description:
            'Draft text for a standalone post. On MCP this is the post text field.',
          type: 'string',
        },
        contentId: {
          description: 'Content or ingredient ID to publish directly.',
          type: 'string',
        },
        draftPostId: {
          description:
            'The postId generate_content returned for the text this post hands over, also when you edited that text. The post replaces that draft.',
          type: 'string',
        },
        ingredientId: {
          description: 'Ingredient ID to publish directly.',
          type: 'string',
        },
        firstComment: {
          description:
            'A first comment saved under the draft: Instagram hashtags go here, not in the caption. Names the channel it is for (Instagram, LinkedIn, Facebook or Reddit, or YouTube in the Genfeed app only). With postId it replaces the draft’s existing first comment.',
          properties: {
            platform: {
              description:
                'Channel the comment is for: instagram, linkedin, facebook or reddit, or youtube in the Genfeed app only.',
              type: 'string',
            },
            text: {
              description: 'The comment text, up to 2000 characters.',
              type: 'string',
            },
          },
          required: ['platform', 'text'],
          type: 'object',
        },
        mediaUrls: {
          description:
            'Hosted Library asset URLs in slide order. With postId, send it only to change the draft’s media: the list becomes that draft’s media and an empty list removes it. Leave it out to keep the media.',
          items: { type: 'string' },
          type: 'array',
        },
        platform: {
          description:
            'Network the post is written for, such as x, linkedin, instagram or facebook. Required to save a new draft, connected or not: the reviewer sees the draft as that network shows it. With postId it changes the network of the draft; left out, the draft keeps it.',
          type: 'string',
        },
        platforms: {
          description: 'Platforms to publish the content item to.',
          items: {
            type: 'string',
          },
          type: 'array',
        },
        postId: {
          description:
            'MCP only. The postId returned when a draft was saved. Pass the same brandId and the content, title, platform or mediaUrls to change; the draft is updated in place and keeps what you leave out, and its visibility. An unavailable draft fails the call instead of saving a new one.',
          minLength: 1,
          type: 'string',
        },
        postingSetId: {
          type: 'string',
          description: 'Selected posting set ID.',
        },
        timezone: {
          type: 'string',
          description: 'Timezone used for scheduling.',
        },
        targets: {
          type: 'array',
          items: PUBLISH_TARGET_SCHEMA,
          description:
            'Per-account publish or schedule settings for the Genfeed app. On MCP use create_scheduled_release.',
        },
        scheduledAt: {
          description:
            'Genfeed app only: ISO datetime to schedule the post. Not accepted on MCP, which never schedules from create_post; use create_scheduled_release.',
          type: 'string',
        },
        suggestTime: {
          description:
            'Put a recommended time on the approval card, with what it is based on. Ignored when scheduledAt is set. Leave it out when the person asked to publish now.',
          type: 'boolean',
        },
        title: {
          description:
            'Optional draft title, saved separately from the post text. When omitted, the first 100 text characters are used.',
          type: 'string',
        },
        textContent: {
          description: 'Post text or caption supplied for review.',
          type: 'string',
        },
        visibility: {
          description:
            'Desired audience visibility. A draft can save this preference before a channel is chosen; the eventual channel must support it.',
          enum: ['public', 'private', 'unlisted'],
          type: 'string',
        },
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
  ...OVERLAP_WORKFLOW_TOOLS,
  {
    // Minimum charge across types (music). The per-type floor gates
    // affordability (`MEDIA_GENERATION_CREDIT_FLOORS`); the generation
    // endpoint bills the real amount (issue #482).
    creditCost: Math.min(...Object.values(MEDIA_GENERATION_CREDIT_FLOORS)),
    description:
      'Generate an image, video, avatar, voice (text-to-speech) or music track. Set type; a parameter marked for another type is rejected. For model, pass a key from get_generation_options models, or omit it so the router picks. Image, video, music and voice results include generationHarness with structuredPrompt and the exact submitted prompt: show that prompt with the result instead of reconstructing it. Pass optional structuredPrompt slots to lock specific categories (subject, scene, camera, lighting, genre, tempo, delivery, etc.) without losing them during enhancement. Image and video require a resolved model-specific quote and confirmation. A single clip longer than the model reaches is refused, never shortened: plan several clips instead. In the Agent a video starts as a draft (a fast, short, low-resolution render the user reviews first) and the full clip renders only when the user approves the draft; pass isDraft false only when the user asked for the full render directly. The endpoint bills the prepared request; an unresolved quote never means free generation. Type avatar uses saved defaults unless photoIngredientId or voiceId overrides them. Supply a topic in prompt, exact words with isVerbatim true, or audioIngredientId alone for saved narration.',
    mcpDescription:
      'Generate image, video, avatar, voice (TTS) or music. Rejects fields for other types. Use model keys from get_generation_options or omit for routing. Results include generationHarness exact submitted prompt and structuredPrompt; do not reconstruct. Optional structuredPrompt locks specific slots per type. Requires resolved model-specific quote and confirmation for image/video; bills the prepared request. A single clip longer than the model reaches is refused, never shortened: plan several clips instead. Video runs exactly the model, duration and resolution passed; for a cheaper first look, send draft-sized settings (a fast model, lowest resolution, shortest length) with isDraft true, then the full settings once the draft is approved. Unresolved quotes never mean free generation. Type avatar uses saved defaults unless photoIngredientId or voiceId overrides them. Supply a topic in prompt, exact words with isVerbatim true, or audioIngredientId alone for saved narration.',
    name: 'generate',
    parameters: generationParameters({
      properties: {
        type: {
          description: 'Asset to generate.',
          enum: [...MEDIA_GENERATION_TYPES],
          type: 'string',
        },
        prompt: {
          description:
            'Required unless reusing avatar audioIngredientId. For voice, the exact text to speak. For music, the style, mood, instruments and genre. For avatar, the topic of the video, or the exact words to speak when isVerbatim is true.',
          type: 'string',
        },
        model: {
          description: `Image, video or music use the exact models[].key from get_generation_options. Omit for routing. ${AVATAR_MODEL_DESCRIPTION}`,
          type: 'string',
        },
        brandId: {
          description:
            'Brand that owns this generation. Required when the organization has more than one brand.',
          type: 'string',
        },
        aspectRatio: {
          description:
            'Image, video or avatar only. For example 1:1, 16:9 or 9:16. Avatar defaults to 9:16.',
          type: 'string',
        },
        resolution: {
          description:
            'Image or video only. Use a resolution the chosen model accepts. black-forest-labs/flux-3-image accepts 768sq, 1k (default), 1.5k, 2k or 4k. Video values are model-native, for example 720p, 1080p or 4k; unsupported values are rejected.',
          type: 'string',
        },
        duration: {
          description:
            'Video or music only. Seconds; video models clamp or reject out-of-range values, music accepts 10-300.',
          type: 'number',
        },
        outputs: {
          description: 'Image only. Number of variants.',
          maximum: 8,
          minimum: 1,
          type: 'integer',
        },
        references: {
          description:
            'Image or video only. Asset/ingredient ids or URLs used as character or style references, not the start frame. Max 10 for images, 8 for video.',
          items: { type: 'string' },
          maxItems: 10,
          type: 'array',
        },
        characterHandles: {
          description:
            'Image or video only. Brand character handles resolved into reference images. Max 4; unresolvable handles fail the call.',
          items: { type: 'string' },
          maxItems: 4,
          type: 'array',
        },
        imageUrl: {
          description:
            'Video only. Start frame for image-to-video: the Library image id (from a generated image, get_assets, or a handed-off ingredient record). With audioUrl, talking-avatar lip-sync.',
          type: 'string',
        },
        audioUrl: {
          description:
            'Video only. Audio URL for avatar lip-sync together with imageUrl.',
          type: 'string',
        },
        endFrame: {
          description: 'Video only. Image ingredient id for the final frame.',
          type: 'string',
        },
        isDraft: {
          description:
            'Video only. Marks the render as a draft, the cheap first pass (a fast model of the same family, the lowest resolution, the shortest length) that the user approves into the full clip. In the Agent a video starts as a draft: omit isDraft for that, and pass false only when the user asked for the full render directly. Genfeed sets true on the draft run itself. Outside the Agent the call runs exactly the settings given, so pass true only with draft-sized settings.',
          type: 'boolean',
        },
        sourceVideoId: {
          description:
            'Video only. Owned Library video id to edit. Omit model to let the router choose one that edits video. Preserves source length and aspect ratio. Separate references supply face/outfit identity. Distinct from videoReferences, which borrow motion. Input plus output video is quoted before approval. Cannot combine with imageUrl, endFrame, audioUrl or a draft.',
          type: 'string',
          minLength: 1,
          maxLength: 255,
          pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{0,254}$',
        },
        videoReferences: {
          description:
            'Video only. Video ingredient ids for models supporting video references.',
          items: { type: 'string' },
          maxItems: 10,
          type: 'array',
        },
        ...AVATAR_INPUTS,
        voiceId: {
          description:
            'Voice or avatar only. Saved voice id from get_assets type voice, or a catalog voice id for voice. For avatar, omit to use the brand default voice.',
          type: 'string',
        },
        isVerbatim: {
          description:
            'Voice or avatar only. For voice, defaults to true (speaks prompt byte-for-byte; pass false to polish cadence). For avatar, true speaks prompt as written and false/omitted writes a script from the topic.',
          type: 'boolean',
        },
        briefId: {
          description:
            'Image or video only. The id generate_media(action=brief) returned, for a version of that brief. Versions of one brief are alternates of one piece, so they are not counted as further clips. Leave it out for anything else.',
          type: 'string',
        },
        isSeparateVideo: {
          description:
            'Video only. True when the person asked for a separate video, unrelated to the clips already made in this conversation. Never set it for a further clip of the same video: that needs an approved plan.',
          type: 'boolean',
        },
        harness: {
          description:
            'Image, video, music or voice only. Override saved prompt enhancement for this generation. False preserves the prompt text and explicit structuredPrompt slots without LLM rewriting.',
          type: 'boolean',
        },
        keepWording: {
          description:
            "Image or video only. Keep your prompt wording: it is not rewritten, and the reference-role lines and the brand's constraints are appended. Use it instead of harness:false when the prompt is already written.",
          type: 'boolean',
        },
        idempotencyKey: {
          description:
            'Image or video only. A string you choose and keep for this one request, up to 80 characters. Resend the same key when you retry after an error or a timeout and the existing job is returned instead of a second billed one. A new request needs a new key.',
          maxLength: 80,
          minLength: 1,
          type: 'string',
        },
        transparentBackground: {
          description:
            'Image only. Render the subject on a transparent background (PNG). Only Nano Banana 3 supports it; other models ignore it and say so. Prices the same as the resolution tier asked for.',
          type: 'boolean',
        },
        brandLayer: {
          description:
            "Image only. Off by default. Asks the model for a clean picture, then lays the brand kit's own logo file and an exact headline in the brand font over a copy. The job returns the clean picture; once delivered, generationHarness.brandLayer names the copy's ingredientId. Put the headline here, not in prompt.",
          properties: {
            headline: {
              description: 'Exact single-line text to set. Max 120 characters.',
              maxLength: 120,
              type: 'string',
            },
            logo: {
              description: "Place the brand kit's logo.",
              type: 'boolean',
            },
          },
          type: 'object',
        },
        brandMode: {
          description:
            "Image, video, music or voice only. Pass 'raw' only after the user explicitly chose to generate without brand: no brand identity applies. Never set it on your own after a brand enhancement failure.",
          enum: ['raw'],
          type: 'string',
        },
        requestedSkillSlugs: {
          description:
            'Image or video only. Explicit skill selections for this generation; additive to brand guidance.',
          items: {
            maxLength: 160,
            minLength: 1,
            pattern: '^[a-zA-Z0-9][a-zA-Z0-9-]*$',
            type: 'string',
          },
          maxItems: 8,
          type: 'array',
        },
        selectedContext: {
          description:
            'Image or video only. Transient task context for this generation. Not saved as Knowledge.',
          properties: {
            persist: {
              description:
                'Must stay false. Persistent save is a separate action.',
              type: 'boolean',
            },
            sourceIds: {
              description:
                'Authorized Knowledge source ids to apply to this task.',
              items: { type: 'string' },
              maxItems: 8,
              type: 'array',
            },
            text: {
              description: 'Task-only context text. Max 8000 characters.',
              type: 'string',
            },
          },
          type: 'object',
        },
        structuredPrompt: {
          description:
            'Image, video, music or voice only. Optional canonical structured prompt slots locked over LLM enhancement. Image/video: intent, subject, action, scene, layout (who is where, sides, screen direction), scale (real sizes of the named subjects and props), constraints (invariants such as object counts and contact rules), continuity (what must match the previous clip or the start frame), camera, cameraMovement (video), lens, lighting, style, mood, theme, sounds (video), speech (video), avoid. Music: intent, genre, mood, tempo, instruments, structure, vocals, avoid. Voice: intent, delivery, pacing, emphasis, isVerbatim.',
          properties: {
            action: { type: 'string' },
            avoid: { items: { type: 'string' }, maxItems: 12, type: 'array' },
            camera: { type: 'string' },
            cameraMovement: { type: 'string' },
            constraints: { type: 'string' },
            continuity: { type: 'string' },
            delivery: { type: 'string' },
            emphasis: {
              items: { type: 'string' },
              maxItems: 12,
              type: 'array',
            },
            genre: { type: 'string' },
            instruments: {
              items: { type: 'string' },
              maxItems: 12,
              type: 'array',
            },
            intent: { type: 'string' },
            isVerbatim: { type: 'boolean' },
            layout: { type: 'string' },
            lens: { type: 'string' },
            lighting: { type: 'string' },
            mood: { type: 'string' },
            pacing: { type: 'string' },
            scale: { type: 'string' },
            scene: { type: 'string' },
            sounds: { items: { type: 'string' }, maxItems: 12, type: 'array' },
            speech: { type: 'string' },
            structure: { type: 'string' },
            style: { type: 'string' },
            subject: { type: 'string' },
            tempo: { type: 'string' },
            theme: { type: 'string' },
            vocals: { type: 'string' },
          },
          type: 'object',
        },
      },
      type: 'object',
    }),
    requiredRole: 'user',
  },
  ...OVERLAP_QUERY_TOOLS,
  ...OVERLAP_LIBRARY_TOOLS,
  ...OVERLAP_NEWSLETTER_TOOLS,
  ...OVERLAP_KNOWLEDGE_TOOLS,
  ...OVERLAP_GENERATION_TOOLS,
  ...OVERLAP_PUBLISHING_TOOLS,
  ...WORKFLOW_CONTROL_TOOLS,
];
