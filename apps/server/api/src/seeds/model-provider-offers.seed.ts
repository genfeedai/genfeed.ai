import { associateProviderVariant } from '@api/collections/models/utils/associate-provider-variant.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MODEL_PROVIDER_ASSOCIATIONS } from '@genfeedai/contracts/constants';
import { toPrismaJson } from '@genfeedai/prisma';

export const KIE_KLING_INPUT_SCHEMA = {
  $id: 'kie-kling-3.0',
  type: 'object',
  additionalProperties: false,
  properties: {
    prompt: { type: 'string', minLength: 1, maxLength: 2500 },
    mode: { type: 'string', enum: ['std', 'pro'] },
    sound: { type: 'boolean' },
    duration: {
      type: 'string',
      enum: Array.from({ length: 13 }, (_, i) => String(i + 3)),
    },
    aspect_ratio: { type: 'string', enum: ['1:1', '16:9', '9:16'] },
    image_urls: {
      type: 'array',
      items: { type: 'string', format: 'uri' },
      maxItems: 2,
    },
    multi_shots: { type: 'boolean', const: false, default: false },
  },
  required: ['prompt', 'mode', 'sound', 'duration'],
};

const KIE_H3_DURATIONS = Array.from({ length: 12 }, (_, i) => i + 4);
const KIE_H3_FRAME_URL = {
  type: 'string',
  format: 'uri',
  pattern: '^(https?|oss)://',
};

/**
 * kie's MiniMax H3 text-to-video input (docs.kie.ai, read 2026-11-23). No
 * duration default: Replicate defaults to 5 and kie to 6, so a request that
 * names none is refused rather than quoted at the wrong length.
 */
export const KIE_MINIMAX_H3_TEXT_INPUT_SCHEMA = {
  $id: 'kie-minimax-h3-text',
  type: 'object',
  additionalProperties: false,
  properties: {
    prompt: { type: 'string', minLength: 1, maxLength: 7000 },
    aspect_ratio: {
      type: 'string',
      enum: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
    },
    duration: { type: 'integer', enum: KIE_H3_DURATIONS },
    resolution: { type: 'string', enum: ['768P', '2K'], default: '2K' },
  },
  required: ['prompt', 'aspect_ratio', 'duration'],
};

/**
 * kie's MiniMax H3 image-to-video input. kie needs a first frame, a last
 * frame, or both; the offer adapter enforces that, as the JSON schema
 * conversion does not check `anyOf`.
 */
export const KIE_MINIMAX_H3_IMAGE_INPUT_SCHEMA = {
  $id: 'kie-minimax-h3-image',
  type: 'object',
  additionalProperties: false,
  properties: {
    prompt: { type: 'string', minLength: 1, maxLength: 7000 },
    first_frame_url: KIE_H3_FRAME_URL,
    last_frame_url: KIE_H3_FRAME_URL,
    duration: { type: 'integer', enum: KIE_H3_DURATIONS },
    resolution: { type: 'string', enum: ['768P', '2K'], default: '2K' },
  },
  required: ['prompt', 'duration'],
};

/**
 * kie's Wan 3.0 video input (docs.kie.ai, read 2026-11-23), without the
 * reference media fields: kie bills reference video seconds, which the reviewed
 * rates do not model, so the offer never sends them.
 */
export const KIE_WAN_3_INPUT_SCHEMA = {
  $id: 'kie-wan-3',
  type: 'object',
  additionalProperties: false,
  properties: {
    prompt: { type: 'string', minLength: 1, maxLength: 20000 },
    first_frame_url: { type: 'string', format: 'uri' },
    resolution: {
      type: 'string',
      enum: ['480P', '720P', '1080P'],
      default: '1080P',
    },
    aspect_ratio: {
      type: 'string',
      enum: ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16'],
      default: 'adaptive',
    },
    duration: { type: 'integer', minimum: 2, maximum: 30, default: 5 },
    seed: { type: 'integer', minimum: 0, maximum: 2147483647 },
  },
  required: ['prompt'],
};

/**
 * kie's Seedance 2.0 Fast input (docs.kie.ai, read 2026-11-23), without the
 * reference media, web search and seed fields the offer never sends. Duration
 * is 4 to 15 s (kie also takes -1, which Replicate's builder never sends).
 */
export const KIE_SEEDANCE_FAST_INPUT_SCHEMA = {
  $id: 'kie-seedance-2-fast',
  type: 'object',
  additionalProperties: false,
  properties: {
    prompt: { type: 'string', minLength: 3, maxLength: 20000 },
    first_frame_url: { type: 'string', minLength: 1 },
    last_frame_url: { type: 'string', minLength: 1 },
    generate_audio: { type: 'boolean', default: true },
    resolution: { type: 'string', enum: ['480p', '720p'], default: '720p' },
    aspect_ratio: {
      type: 'string',
      enum: ['1:1', '4:3', '3:4', '16:9', '9:16'],
      default: '16:9',
    },
    duration: { type: 'integer', minimum: 4, maximum: 15, default: 5 },
  },
  required: ['prompt'],
};

/**
 * Fliq's Seedance 2.0 text-to-video input (letsfliq.com/docs, read
 * 2026-12-07), without the frame and reference media fields the offer never
 * sends. Fliq names the aspect ratio `ratio` and takes 4 to 15 s; the defaults
 * match Replicate's, so an omitted field is quoted as Replicate would.
 */
function fliqSeedanceInputSchema(
  id: string,
  resolutions: readonly string[],
  maxPromptLength?: number,
) {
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
      resolution: { type: 'string', enum: [...resolutions], default: '720p' },
      ratio: {
        type: 'string',
        enum: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
        default: '16:9',
      },
      duration: { type: 'integer', minimum: 4, maximum: 15, default: 5 },
    },
    required: ['prompt'],
  };
}

/**
 * Fliq's Seedream 5.5 input (letsfliq.com/models/seedream-5.5/api, read
 * 2026-12-07). The offer sends the prompt separately and a `WxH` size at the
 * 2K tier for the requested ratio; references and a seed are never sent.
 */
export const FLIQ_SEEDREAM_INPUT_SCHEMA = {
  $id: 'fliq-seedream-5-5',
  type: 'object',
  additionalProperties: false,
  properties: { size: { type: 'string', minLength: 3 } },
  required: ['size'],
};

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

const PROVIDER_REGISTRATIONS = [
  {
    category: 'video',
    provider: 'kie',
    key: 'kie/kling-3.0',
    endpoint: 'kling-3.0/video',
    label: 'Kling 3.0 · Kie.ai',
    schemaFamily: 'kie-kling-3.0',
    schema: KIE_KLING_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'kie',
    key: 'kie/minimax-h3-text-to-video',
    endpoint: 'minimax-h3/text-to-video',
    label: 'MiniMax H3 text to video · Kie.ai',
    schemaFamily: 'kie-minimax-h3-text',
    schema: KIE_MINIMAX_H3_TEXT_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'kie',
    key: 'kie/minimax-h3-image-to-video',
    endpoint: 'minimax-h3/image-to-video',
    label: 'MiniMax H3 image to video · Kie.ai',
    schemaFamily: 'kie-minimax-h3-image',
    schema: KIE_MINIMAX_H3_IMAGE_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'kie',
    key: 'kie/wan-3-0-video',
    endpoint: 'wan/3-0-video',
    label: 'Wan 3.0 · Kie.ai',
    schemaFamily: 'kie-wan-3',
    schema: KIE_WAN_3_INPUT_SCHEMA,
  },
  {
    category: 'video',
    provider: 'kie',
    key: 'kie/seedance-2-fast',
    endpoint: 'bytedance/seedance-2-fast',
    label: 'Seedance 2.0 Fast · Kie.ai',
    schemaFamily: 'kie-seedance-2-fast',
    schema: KIE_SEEDANCE_FAST_INPUT_SCHEMA,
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
] as const;

export async function seedProviderOfferRegistrations(
  prisma: PrismaService,
): Promise<number> {
  let written = 0;
  // Provider connections are platform settings; existing operator switches survive every sync.
  for (const provider of ['kie', 'fliq'] as const) {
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
      if (!model || !source) return 0;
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
            data: { modelId: model.id, executionModelId },
          });
          changed++;
        }
      }
      if (!source.isProviderVariant) {
        await associateProviderVariant(tx, model, source);
        changed++;
      }
      return changed;
    });
  }
  return written;
}
