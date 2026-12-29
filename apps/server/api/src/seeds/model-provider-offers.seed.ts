import { associateProviderVariant } from '@api/collections/models/utils/associate-provider-variant.util';
import { FAL_IMAGE_STANDBY_MAPPINGS } from '@api/collections/models/utils/fal-image-standby-offer.util';
import { MEDIA_OFFER_MAPPINGS } from '@api/collections/models/utils/media-offer-input.util';
import { BEATAPI_VIDEO_INPUTS } from '@api/seeds/fixtures/beatapi-rate-schemas';
import kling45Input from '@api/services/prompt-builder/builders/replicate/fixtures/kling-v4.5-preview.input.json';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  FAL_IMAGE_STANDBY_OFFERS,
  GPT_IMAGE_26_OFFERS,
  HEYGEN_VIDEO_OFFER,
  KLING_45_OFFER,
  LYRIA_PRO_OFFER,
  MODEL_PROVIDER_ASSOCIATIONS,
  REVIEWED_MEDIA_OFFERS,
} from '@genfeedai/contracts/constants';
import { type Prisma, toPrismaJson } from '@genfeedai/prisma';
import { platformTenantProof } from '@libs/prisma/platform-scope';
import { z } from 'zod';

const mediaUrl = { type: 'string', format: 'uri', pattern: '^https://' };

/**
 * Fliq's Seedance input in Genfeed's field names; `buildFliqVideoBody` maps the
 * media fields to Fliq's content roles. Fliq names the aspect ratio `ratio`.
 * The defaults match Replicate's, so an omitted field is quoted as Replicate
 * would. Reference video is left out because Fliq prices it separately.
 */
function fliqSeedanceInputSchema(
  id: string,
  resolutions: readonly string[],
  maxPromptLength?: number,
) {
  const is25 = id === 'fliq-seedance-2-5';
  return {
    $id: id,
    type: 'object',
    additionalProperties: false,
    properties: {
      prompt: {
        type: 'string',
        minLength: 1,
        ...(maxPromptLength ? { maxLength: maxPromptLength } : {}),
      },
      generate_audio: { type: 'boolean', default: true },
      image: mediaUrl,
      last_frame: mediaUrl,
      reference_images: {
        type: 'array',
        items: mediaUrl,
        maxItems: is25 ? 30 : 9,
      },
      reference_audios: {
        type: 'array',
        items: mediaUrl,
        maxItems: is25 ? 10 : 3,
      },
      resolution: { type: 'string', enum: [...resolutions], default: '720p' },
      ratio: {
        type: 'string',
        enum: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'],
        default: '16:9',
      },
      duration: {
        type: 'integer',
        minimum: 4,
        maximum: is25 ? 30 : 15,
        default: 5,
      },
    },
    required: ['prompt'],
  };
}

/**
 * Fliq's Seedream 5.5 input. The prompt is sent separately, `size` is the `WxH`
 * Fliq receives, and `resolution` only selects the price tier.
 */
export const FLIQ_SEEDREAM_INPUT_SCHEMA = {
  $id: 'fliq-seedream-5-5',
  type: 'object',
  additionalProperties: false,
  properties: {
    size: { type: 'string', minLength: 3 },
    resolution: { type: 'string', enum: ['1K', '1.5K', '2K'] },
  },
  required: ['size', 'resolution'],
};

export const FLIQ_SEEDANCE_25_INPUT_SCHEMA = fliqSeedanceInputSchema(
  'fliq-seedance-2-5',
  ['480p', '720p', '1080p', '4K'],
);
export const FLIQ_SEEDANCE_INPUT_SCHEMA = fliqSeedanceInputSchema(
  'fliq-seedance-2-0',
  ['480p', '720p', '1080p'],
);
export const FLIQ_SEEDANCE_FAST_INPUT_SCHEMA = fliqSeedanceInputSchema(
  'fliq-seedance-2-0-fast',
  ['480p', '720p'],
);
export const FLIQ_SEEDANCE_MINI_INPUT_SCHEMA = fliqSeedanceInputSchema(
  'fliq-seedance-2-0-mini',
  ['480p', '720p'],
  4000,
);

const FAL_HAPPY_WAN_COMMON_PROPERTIES = {
  prompt: { type: 'string', minLength: 1, maxLength: 25000 },
  resolution: {
    type: 'string',
    enum: ['480p', '720p', '1080p'],
    default: '1080p',
  },
  aspect_ratio: {
    type: 'string',
    enum: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
    default: 'adaptive',
  },
  duration: { type: 'integer', minimum: 2, maximum: 45, default: 5 },
  audio: { type: 'boolean', default: true },
  enable_safety_checker: { type: 'boolean', default: true },
};

/**
 * fal's Happy Wan text-to-video input (api.fal.ai OpenAPI, read 2026-12-08).
 */
export const FAL_HAPPY_WAN_TEXT_INPUT_SCHEMA = {
  $id: 'fal-happy-wan-text',
  type: 'object',
  additionalProperties: false,
  properties: FAL_HAPPY_WAN_COMMON_PROPERTIES,
  required: ['prompt'],
};

/**
 * fal's Happy Wan image-to-video input (api.fal.ai OpenAPI, read 2026-12-08).
 */
export const FAL_HAPPY_WAN_IMAGE_INPUT_SCHEMA = {
  $id: 'fal-happy-wan-image',
  type: 'object',
  additionalProperties: false,
  properties: {
    ...FAL_HAPPY_WAN_COMMON_PROPERTIES,
    start_image_url: { type: 'string', format: 'uri' },
    end_image_url: { type: 'string', format: 'uri' },
  },
  required: ['prompt'],
};

/**
 * fal's Happy Wan reference-to-video input (api.fal.ai OpenAPI, read
 * 2026-12-08), without reference video/audio fields so input-video billing is
 * never incurred.
 */
export const FAL_HAPPY_WAN_REFERENCE_INPUT_SCHEMA = {
  $id: 'fal-happy-wan-reference',
  type: 'object',
  additionalProperties: false,
  properties: {
    ...FAL_HAPPY_WAN_COMMON_PROPERTIES,
    reference_image_urls: {
      type: 'array',
      items: { type: 'string', format: 'uri' },
      maxItems: 50,
    },
  },
  required: ['prompt'],
};

/**
 * fal's FLUX.1 [schnell] text-to-image input (api.fal.ai OpenAPI, read
 * 2026-12-09).
 */
export const FAL_FLUX_SCHNELL_INPUT_SCHEMA = {
  $id: 'fal-flux-schnell',
  type: 'object',
  additionalProperties: false,
  properties: {
    prompt: { type: 'string', minLength: 1 },
    image_size: {
      type: 'string',
      enum: [
        'square_hd',
        'square',
        'portrait_4_3',
        'portrait_16_9',
        'landscape_4_3',
        'landscape_16_9',
      ],
      default: 'landscape_4_3',
    },
    num_inference_steps: {
      type: 'integer',
      minimum: 1,
      maximum: 12,
      default: 4,
    },
    seed: { type: 'integer' },
    num_images: { type: 'integer', minimum: 1, maximum: 4, default: 1 },
    output_format: { type: 'string', enum: ['jpeg', 'png'], default: 'jpeg' },
    enable_safety_checker: { type: 'boolean', default: true },
  },
  required: ['prompt'],
};

/**
 * fal's FLUX.2 Klein 4B text-to-image input (api.fal.ai OpenAPI, read
 * 2026-12-09).
 */
export const FAL_FLUX_2_KLEIN_4B_INPUT_SCHEMA = {
  $id: 'fal-flux-2-klein-4b',
  type: 'object',
  additionalProperties: false,
  properties: {
    prompt: { type: 'string', minLength: 1 },
    image_size: {
      type: 'string',
      enum: [
        'square_hd',
        'square',
        'portrait_4_3',
        'portrait_16_9',
        'landscape_4_3',
        'landscape_16_9',
      ],
      default: 'landscape_4_3',
    },
    num_inference_steps: {
      type: 'integer',
      minimum: 1,
      maximum: 8,
      default: 4,
    },
    seed: { type: 'integer' },
    num_images: { type: 'integer', minimum: 1, maximum: 4, default: 1 },
    output_format: {
      type: 'string',
      enum: ['jpeg', 'png', 'webp'],
      default: 'png',
    },
    enable_safety_checker: { type: 'boolean', default: true },
  },
  required: ['prompt'],
};

/**
 * fal's MiniMax Hailuo 2.3 Fast standard image-to-video input (api.fal.ai
 * OpenAPI, read 2026-12-09).
 */
export const FAL_HAILUO_23_FAST_INPUT_SCHEMA = {
  $id: 'fal-hailuo-2-3-fast-i2v',
  type: 'object',
  additionalProperties: false,
  properties: {
    prompt: { type: 'string', minLength: 1, maxLength: 2000 },
    image_url: { type: 'string', format: 'uri' },
    duration: { type: 'string', enum: ['6', '10'], default: '6' },
    prompt_optimizer: { type: 'boolean', default: true },
    enable_safety_checker: { type: 'boolean', default: true },
  },
  required: ['prompt', 'image_url'],
};

/**
 * fal's Sync Lipsync 2 input (api.fal.ai OpenAPI, read 2026-12-09).
 */
export const FAL_SYNC_LIPSYNC_V2_INPUT_SCHEMA = {
  $id: 'fal-sync-lipsync-v2',
  type: 'object',
  additionalProperties: false,
  properties: {
    video_url: { type: 'string', format: 'uri' },
    audio_url: { type: 'string', format: 'uri' },
    sync_mode: {
      type: 'string',
      enum: ['cut_off', 'loop', 'bounce', 'silence', 'remap'],
      default: 'cut_off',
    },
    enable_safety_checker: { type: 'boolean', default: true },
  },
  required: ['video_url', 'audio_url'],
};

/**
 * GPT Image 2.6 on Replicate, text only (schema read 2026-12-28). The prompt is
 * not required: a price is quoted before the prompt is composed.
 */
export const REPLICATE_GPT_IMAGE_2_6_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    prompt: { type: 'string', minLength: 1 },
    aspect_ratio: {
      type: 'string',
      enum: ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16'],
    },
    quality: { type: 'string', enum: ['low', 'medium', 'high'] },
    number_of_images: { type: 'integer', const: 1 },
    output_format: { type: 'string', const: 'png' },
  },
  required: ['aspect_ratio', 'quality'],
};

export const MEDIA_OFFER_REGISTRATIONS = [
  ...REVIEWED_MEDIA_OFFERS.map((offer) => {
    return {
      key: offer.executionModelKey,
      endpoint: offer.endpoint,
      provider: offer.provider,
      label: offer.executionModelKey,
      category: 'video',
      schemaFamily:
        offer.provider === 'replicate' ? 'replicate-video-v1' : 'video-text-v1',
      schema: z.toJSONSchema(
        MEDIA_OFFER_MAPPINGS[offer.endpoint].schema,
      ) as Prisma.InputJsonObject,
    };
  }),
  {
    key: LYRIA_PRO_OFFER.executionModelKey,
    endpoint: LYRIA_PRO_OFFER.endpoint,
    provider: LYRIA_PRO_OFFER.provider,
    label: 'Lyria 3 Pro',
    category: 'music',
    schemaFamily: 'replicate-music-v1',
    // Only the composed prompt is common to both music adapters.
    schema: {
      type: 'object',
      properties: { prompt: { type: 'string', minLength: 1 } },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
];

/** The fal endpoints that stand by for Replicate's image models. */
export const FAL_IMAGE_STANDBY_REGISTRATIONS = Object.values(
  FAL_IMAGE_STANDBY_OFFERS,
).map((offer) => {
  const { schema } = FAL_IMAGE_STANDBY_MAPPINGS[offer.endpoint];
  return {
    category:
      offer.endpoint === FAL_IMAGE_STANDBY_OFFERS.FLUX_3_EDIT.endpoint
        ? 'image-edit'
        : 'image',
    provider: offer.provider,
    key: offer.executionModelKey,
    endpoint: offer.endpoint,
    label: offer.executionModelKey,
    schemaFamily:
      'image_urls' in schema.shape ? 'image-edit-multi-v1' : 'image-text-v1',
    schema: z.toJSONSchema(schema) as Prisma.InputJsonObject,
  };
});

const PROVIDER_REGISTRATIONS = [
  ...MEDIA_OFFER_REGISTRATIONS,
  ...FAL_IMAGE_STANDBY_REGISTRATIONS,
  ...GPT_IMAGE_26_OFFERS.map((offer) => ({
    category: 'image',
    provider: offer.provider,
    key: offer.executionModelKey,
    endpoint: offer.endpoint,
    label: offer.executionModelKey,
    schemaFamily: 'replicate-image-v1',
    schema: REPLICATE_GPT_IMAGE_2_6_INPUT_SCHEMA,
  })),
  {
    category: 'video',
    provider: KLING_45_OFFER.provider,
    key: KLING_45_OFFER.executionModelKey,
    endpoint: KLING_45_OFFER.endpoint,
    label: 'Kling 4.5 Preview · Replicate',
    schemaFamily: 'replicate-video-v1',
    schema: kling45Input,
  },
  {
    category: 'video',
    provider: 'beatapi',
    key: 'beatapi/seedance-2',
    endpoint: 'seedance-2',
    label: 'Seedance 2.0 · BeatAPI',
    schemaFamily: 'beatapi-seedance-2',
    schema: BEATAPI_VIDEO_INPUTS['seedance-2'],
  },
  {
    category: 'video',
    provider: 'beatapi',
    key: 'beatapi/seedance-2-fast',
    endpoint: 'seedance-2-fast',
    label: 'Seedance 2.0 Fast · BeatAPI',
    schemaFamily: 'beatapi-seedance-2-fast',
    schema: BEATAPI_VIDEO_INPUTS['seedance-2-fast'],
  },
  {
    category: 'video',
    provider: 'beatapi',
    key: 'beatapi/seedance-2-mini',
    endpoint: 'seedance-2-mini',
    label: 'Seedance 2.0 Mini · BeatAPI',
    schemaFamily: 'beatapi-seedance-2-mini',
    schema: BEATAPI_VIDEO_INPUTS['seedance-2-mini'],
  },
  {
    category: 'video',
    provider: 'beatapi',
    key: 'beatapi/seedance-2.5',
    endpoint: 'seedance-2.5',
    label: 'Seedance 2.5 · BeatAPI',
    schemaFamily: 'beatapi-seedance-2.5',
    schema: BEATAPI_VIDEO_INPUTS['seedance-2.5'],
  },
  {
    category: 'video',
    provider: 'beatapi',
    key: 'beatapi/minimax-h3',
    endpoint: 'minimax-h3',
    label: 'MiniMax H3 · BeatAPI',
    schemaFamily: 'beatapi-minimax-h3',
    schema: BEATAPI_VIDEO_INPUTS['minimax-h3'],
  },
  {
    category: 'video',
    provider: 'fliq',
    key: 'fliq/seedance-2-5',
    endpoint: 'dreamina-seedance-2-5-260628',
    label: 'Seedance 2.5 · Fliq',
    schemaFamily: 'fliq-seedance-2-5',
    schema: FLIQ_SEEDANCE_25_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'fliq',
    key: 'fliq/seedance-2-0',
    endpoint: 'dreamina-seedance-2-0-260128',
    label: 'Seedance 2.0 · Fliq',
    schemaFamily: 'fliq-seedance-2-0',
    schema: FLIQ_SEEDANCE_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'fliq',
    key: 'fliq/seedance-2-0-fast',
    endpoint: 'dreamina-seedance-2-0-fast-260128',
    label: 'Seedance 2.0 Fast · Fliq',
    schemaFamily: 'fliq-seedance-2-0-fast',
    schema: FLIQ_SEEDANCE_FAST_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'fliq',
    key: 'fliq/seedance-2-0-mini',
    endpoint: 'dreamina-seedance-2-0-mini-260615',
    label: 'Seedance 2.0 Mini · Fliq',
    schemaFamily: 'fliq-seedance-2-0-mini',
    schema: FLIQ_SEEDANCE_MINI_INPUT_SCHEMA,
  },
  {
    category: 'image',
    provider: 'fliq',
    key: 'fliq/seedream-5-5',
    endpoint: 'dola-seedream-5-5-261028',
    label: 'Seedream 5.5 · Fliq',
    schemaFamily: 'fliq-seedream-5-5',
    schema: FLIQ_SEEDREAM_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'fal',
    key: 'fal/alibaba/happy-wan/text-to-video',
    endpoint: 'alibaba/happy-wan/text-to-video',
    label: 'HappyWan text to video · fal',
    schemaFamily: 'video-text-v1',
    schema: FAL_HAPPY_WAN_TEXT_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'fal',
    key: 'fal/alibaba/happy-wan/image-to-video',
    endpoint: 'alibaba/happy-wan/image-to-video',
    label: 'HappyWan image to video · fal',
    schemaFamily: 'video-image-v1',
    schema: FAL_HAPPY_WAN_IMAGE_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'fal',
    key: 'fal/alibaba/happy-wan/reference-to-video',
    endpoint: 'alibaba/happy-wan/reference-to-video',
    label: 'HappyWan reference to video · fal',
    schemaFamily: 'video-reference-v1',
    schema: FAL_HAPPY_WAN_REFERENCE_INPUT_SCHEMA,
  },
  {
    category: 'image',
    provider: 'fal',
    key: 'fal-ai/flux/schnell',
    endpoint: 'fal-ai/flux/schnell',
    label: 'FLUX Schnell · fal',
    schemaFamily: 'image-text-v1',
    schema: FAL_FLUX_SCHNELL_INPUT_SCHEMA,
  },
  {
    category: 'image',
    provider: 'fal',
    key: 'fal-ai/flux-2/klein/4b',
    endpoint: 'fal-ai/flux-2/klein/4b',
    label: 'FLUX.2 Klein 4B · fal',
    schemaFamily: 'image-text-v1',
    schema: FAL_FLUX_2_KLEIN_4B_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'fal',
    key: 'fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video',
    endpoint: 'fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video',
    label: 'Hailuo 2.3 Fast · fal',
    schemaFamily: 'video-image-v1',
    schema: FAL_HAILUO_23_FAST_INPUT_SCHEMA,
  },
  {
    category: 'video-edit',
    provider: 'fal',
    key: 'fal-ai/sync-lipsync/v2',
    endpoint: 'fal-ai/sync-lipsync/v2',
    label: 'Lipsync 2 · fal',
    schemaFamily: 'video-lipsync-v1',
    schema: FAL_SYNC_LIPSYNC_V2_INPUT_SCHEMA,
  },
] as const;

export async function seedProviderOfferRegistrations(
  prisma: PrismaService,
): Promise<number> {
  let written = 0;
  // Provider connections are platform settings; existing operator switches survive every sync.
  for (const provider of ['beatapi', 'fliq'] as const) {
    if (
      !(await prisma.providerRoutingSetting.findUnique({
        where: { provider },
      }))
    ) {
      await prisma.providerRoutingSetting.create({
        data: { provider, isActive: false },
      });
      written++;
    }
  }
  for (const registration of PROVIDER_REGISTRATIONS) {
    // tenant-scope-ignore: `key` is globally unique; the presence check must also see soft-deleted rows or the create below would violate it.
    if (await prisma.model.findUnique({ where: { key: registration.key } }))
      continue;
    await prisma.model.create({
      data: {
        key: registration.key,
        ...(registration.key === KLING_45_OFFER.executionModelKey
          ? { hasSpeech: true, hasAudioToggle: false, maxReferences: 1 }
          : {}),
        endpoint: registration.endpoint,
        label: registration.label,
        category: registration.category,
        provider: registration.provider,
        isActive: true,
        isPublic: false,
        isProviderVariant: true,
        cost: 0,
        pricingType: 'conditional',
        providerSchemaFamily: registration.schemaFamily,
        providerInputSchema: toPrismaJson(registration.schema),
      },
    });
    written++;
  }
  return written;
}

export async function seedProviderOfferAssociations(
  prisma: PrismaService,
): Promise<number> {
  let written = 0;
  for (const association of MODEL_PROVIDER_ASSOCIATIONS) {
    written += await prisma.$transaction(async (tx) => {
      const model = await tx.model.findFirst({
        where: {
          key: association.modelKey,
          organizationId: null,
          isDeleted: false,
        },
      });
      const source = await tx.model.findFirst({
        where: {
          key: association.executionModelKey,
          organizationId: null,
          isDeleted: false,
          provider: association.provider,
          endpoint: association.endpoint,
        },
      });
      if (
        !model ||
        !source ||
        model.lifecycle === 'RETIRED' ||
        source.lifecycle === 'RETIRED'
      )
        return 0;
      let changed = 0;
      for (const executionModelId of [model.id, source.id]) {
        if (
          !(await tx.modelProviderOffer.findUnique({
            where: {
              modelId_executionModelId: { modelId: model.id, executionModelId },
            },
          }))
        ) {
          await tx.modelProviderOffer.create({
            data: {
              modelId: model.id,
              executionModelId,
              // Prefer the alternate on a price tie. Preserve operator edits on reseed.
              ...(association.modelKey === LYRIA_PRO_OFFER.modelKey &&
              executionModelId === model.id
                ? { priority: 1 }
                : {}),
            },
          });
          changed++;
        }
      }
      if (!source.isProviderVariant) {
        // The uncurated direct HeyGen catalog placeholder starts private and
        // inactive. Promote it once, only after the shipped contract is ready.
        // Never undo a retired, rejected, operator-reviewed or disabled offer.
        if (
          source.key === HEYGEN_VIDEO_OFFER.executionModelKey &&
          source.reviewedProviderContractVersion
        ) {
          await tx.model.updateMany({
            where: {
              AND: platformTenantProof(),
              id: source.id,
              operatorOverriddenFields: { isEmpty: true },
              organizationId: null,
              isDeleted: false,
              isProviderVariant: false,
              isPublic: false,
              isActive: false,
              isDiscovered: false,
              isLegacy: false,
              lifecycle: 'AVAILABLE',
              reviewStatus: 'approved',
              reviewedBy: null,
              reviewedAt: null,
              cost: 0,
              reviewedProviderContractVersion:
                source.reviewedProviderContractVersion,
            },
            data: { isActive: true },
          });
        }
        await associateProviderVariant(tx, model, source);
        changed++;
      }
      return changed;
    });
  }
  return written;
}
