import type { SourceTool } from '../../../interfaces/source-tool.interface';

const id = {
  type: 'string',
  minLength: 1,
  maxLength: 255,
  pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{0,254}$',
};
const revision = { type: 'integer', minimum: 1 };
const stage = {
  type: 'string',
  enum: ['cutaways', 'animatic', 'presenter'],
  description:
    'cutaways: B-roll stills. animatic: cheap spoken draft, and the final voiceover of a faceless video. presenter: HeyGen Avatar IV render, never used by a faceless video.',
};
const cutawayIds = {
  type: 'array',
  items: id,
  minItems: 1,
  maxItems: 60,
  uniqueItems: true,
};
const inputHash = { type: 'string', minLength: 64, maxLength: 64 };
const slideIds = {
  type: 'array',
  items: id,
  minItems: 1,
  maxItems: 12,
  uniqueItems: true,
};
const assetIds = { type: 'array', items: id, maxItems: 20 };

export const MCP_STORYBOARD_CAPABILITY_TOOLS: SourceTool[] = [
  {
    name: 'storyboard_run_capabilities',
    description:
      'Read the current brand-scoped storyboard video model, supported durations, interpolation eligibility and capability version without generating or changing defaults.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { brandId: id, runId: id },
      required: ['brandId', 'runId'],
    },
    creditCost: 0,
    requiredRole: 'user',
  },
  {
    name: 'storyboard_long_form',
    description:
      'Work on a long-form storyboard (voice note to presenter video). create starts one from a transcript or idea dump (brief), or with faceless a voiceover-and-B-roll video with no presenter, the cheap way to make a video without a video model; get reads the run and plan; draft_plan drafts or revises the plan from the brief (instruction); edit_script rewrites segment narration and cutaway briefs by id; approve_plan locks it; quote prices one paid stage and returns its inputHash; estimate prices every stage still left for the whole video without holding credits; translate copies the storyboard into a new one with the script in another language, keeping the presenter, cutaways and stills, and returns the copy; reconcile picks up finished renders; assemble opens the animatic or final edit as an Editor project. Never charges credits.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: [
            'create',
            'get',
            'draft_plan',
            'edit_script',
            'approve_plan',
            'quote',
            'estimate',
            'translate',
            'reconcile',
            'assemble',
          ],
        },
        brandId: id,
        runId: { ...id, description: 'Every action except create.' },
        clientRequestId: {
          type: 'string',
          format: 'uuid',
          description:
            'create and translate only: a new UUID for this video or copy.',
        },
        brief: {
          type: 'string',
          minLength: 1,
          maxLength: 20000,
          description:
            'create only: the voice-note transcript or idea dump to script.',
        },
        faceless: {
          type: 'object',
          additionalProperties: false,
          description:
            'create only: make a faceless video, a voiceover over B-roll stills with captions and no presenter on screen. voiceId is a saved voice from get_generation_catalog (type voice); format defaults to 9:16. Stage animatic is then the final voiceover, stage presenter is not used, and assemble with track final opens the finished edit.',
          properties: {
            voiceId: id,
            format: { type: 'string', enum: ['9:16', '16:9', '1:1'] },
          },
          required: ['voiceId'],
        },
        expectedRevision: {
          ...revision,
          description:
            'Run revision from get; required for draft_plan, edit_script, approve_plan, quote, estimate and translate.',
        },
        instruction: {
          type: 'string',
          minLength: 1,
          maxLength: 2000,
          description: 'draft_plan only: how to revise the current plan.',
        },
        segments: {
          type: 'array',
          maxItems: 150,
          description:
            'edit_script only: segments to change, by id from get. Omitted fields stay.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id,
              sectionLabel: { type: 'string', maxLength: 40 },
              narration: { type: 'string', minLength: 1, maxLength: 2000 },
            },
            required: ['id'],
          },
        },
        cutaways: {
          type: 'array',
          maxItems: 600,
          description:
            'edit_script only: cutaway briefs to change, by id from get. A new brief drops its old still.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id,
              brief: { type: 'string', minLength: 1, maxLength: 1000 },
            },
            required: ['id'],
          },
        },
        stage: { ...stage, description: `quote only. ${stage.description}` },
        cutawayIds: {
          ...cutawayIds,
          description:
            'quote with stage cutaways: these cutaways; omit for every cutaway without footage.',
        },
        language: {
          type: 'string',
          enum: [
            'en',
            'es',
            'fr',
            'de',
            'it',
            'pt',
            'nl',
            'pl',
            'tr',
            'ja',
            'ko',
            'zh',
            'hi',
            'ar',
          ],
          description:
            'translate only: ISO 639-1 code of the language to make the copy in.',
        },
        track: {
          type: 'string',
          enum: ['animatic', 'final'],
          description: 'assemble only: the draft or the finished video.',
        },
      },
      required: ['action', 'brandId'],
    },
    creditCost: 0,
    requiredRole: 'user',
  },
  {
    name: 'start_storyboard_long_form',
    description:
      'Start one quoted paid stage of a long-form storyboard after the user accepts the price from storyboard_long_form quote. Pass the quote inputHash; a changed plan is refused, and finished renders are not charged again. Then call storyboard_long_form reconcile until the stage is ready.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        brandId: id,
        runId: id,
        stage,
        expectedRevision: revision,
        inputHash: {
          ...inputHash,
          description: 'inputHash from the accepted quote.',
        },
        cutawayIds: {
          ...cutawayIds,
          description: 'stage cutaways only: the quoted cutaway ids.',
        },
      },
      required: ['brandId', 'runId', 'stage', 'expectedRevision', 'inputHash'],
    },
    creditCost: 0,
    requiredRole: 'user',
  },
  {
    name: 'storyboard_slideshow',
    description:
      'Work on a photo slideshow (a swipeable 4:5 carousel for Instagram, TikTok or LinkedIn). create starts one from an idea (brief) with optional styleReferenceAssetIds and cast reference images that keep every slide consistent; get reads the run, slides and any draft post; draft_plan drafts or revises the slides (instruction); edit_slides changes slide text, the caption, or the swipe order (order lists every slide id; slides left out are removed); approve_plan locks the slides; quote prices the slide images (all, or slideIds to redo some) and returns its inputHash; reconcile picks up finished images; save_draft_post saves one draft post with the slides in order. Never charges credits, schedules or publishes.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: [
            'create',
            'get',
            'draft_plan',
            'edit_slides',
            'approve_plan',
            'quote',
            'reconcile',
            'save_draft_post',
          ],
        },
        brandId: id,
        runId: { ...id, description: 'Every action except create.' },
        clientRequestId: {
          type: 'string',
          format: 'uuid',
          description: 'create only: a new UUID for this slideshow.',
        },
        brief: {
          type: 'string',
          minLength: 1,
          maxLength: 2000,
          description: 'create only: the idea the slides illustrate.',
        },
        styleReferenceAssetIds: {
          ...assetIds,
          description:
            'create only: images every slide is drawn in the style of.',
        },
        cast: {
          type: 'array',
          maxItems: 6,
          description:
            'create only: recurring people or products, each kept consistent from its reference images.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              name: { type: 'string', minLength: 1, maxLength: 80 },
              referenceAssetIds: { ...assetIds, minItems: 1 },
            },
            required: ['name', 'referenceAssetIds'],
          },
        },
        expectedRevision: {
          ...revision,
          description:
            'Run revision from get; required for draft_plan, edit_slides, approve_plan, quote and save_draft_post.',
        },
        instruction: {
          type: 'string',
          minLength: 1,
          maxLength: 2000,
          description: 'draft_plan only: how to revise the current slides.',
        },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        caption: {
          type: 'string',
          maxLength: 300,
          description: 'edit_slides only: the post caption.',
        },
        slides: {
          type: 'array',
          maxItems: 12,
          description:
            'edit_slides only: slides to change, by id from get. Omitted fields stay.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id,
              description: { type: 'string', minLength: 1, maxLength: 1000 },
              sectionLabel: { type: 'string', maxLength: 40 },
            },
            required: ['id'],
          },
        },
        order: {
          ...slideIds,
          description:
            'edit_slides only: every slide id in the new swipe order. Slides left out are removed.',
        },
        slideIds: {
          ...slideIds,
          description:
            'quote only: redo only these slides; omit for every slide without an image.',
        },
      },
      required: ['action', 'brandId'],
    },
    creditCost: 0,
    requiredRole: 'user',
  },
  {
    name: 'start_storyboard_slideshow',
    description:
      'Start the quoted slide images of a slideshow after the user accepts the price from storyboard_slideshow quote. Pass the quote inputHash; a changed plan is refused, and finished images are not charged again. Then call storyboard_slideshow reconcile until the slides are ready.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        brandId: id,
        runId: id,
        expectedRevision: revision,
        inputHash: {
          ...inputHash,
          description: 'inputHash from the accepted quote.',
        },
        slideIds: {
          ...slideIds,
          description:
            'The quoted slide ids; omit if the quote covered every slide.',
        },
      },
      required: ['brandId', 'runId', 'expectedRevision', 'inputHash'],
    },
    creditCost: 0,
    requiredRole: 'user',
  },
];
