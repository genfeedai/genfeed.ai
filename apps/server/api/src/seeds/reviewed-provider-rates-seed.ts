import { isDeepStrictEqual } from 'node:util';
import {
  deriveRequiredSelectorKeys,
  parseContractReviewedPricing,
} from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { BEATAPI_SCHEMA_FIXTURES } from '@api/seeds/fixtures/beatapi-rate-schemas';
import { ELEVENLABS_SCHEMA_FIXTURES } from '@api/seeds/fixtures/elevenlabs-rate-schemas';
import { FAL_REALTIME_SCHEMA_FIXTURES } from '@api/seeds/fixtures/fal-realtime-rate-schemas';
import { FLIQ_SCHEMA_FIXTURES } from '@api/seeds/fixtures/fliq-rate-schemas';
import { HEYGEN_SCHEMA_FIXTURES } from '@api/seeds/fixtures/heygen-rate-schemas';
import { HIGGSFIELD_SCHEMA_FIXTURES } from '@api/seeds/fixtures/higgsfield-rate-schemas';
import { TRELLIS_SCHEMA_FIXTURES } from '@api/seeds/fixtures/trellis-rate-schemas';
import {
  FAL_FLUX_2_KLEIN_4B_INPUT_SCHEMA,
  FAL_FLUX_SCHNELL_INPUT_SCHEMA,
  FAL_HAILUO_23_FAST_INPUT_SCHEMA,
  FAL_HAPPY_WAN_IMAGE_INPUT_SCHEMA,
  FAL_HAPPY_WAN_REFERENCE_INPUT_SCHEMA,
  FAL_HAPPY_WAN_TEXT_INPUT_SCHEMA,
  FAL_IMAGE_STANDBY_REGISTRATIONS,
  FAL_SYNC_LIPSYNC_V2_INPUT_SCHEMA,
  MEDIA_OFFER_REGISTRATIONS,
  REPLICATE_GPT_IMAGE_2_6_INPUT_SCHEMA,
} from '@api/seeds/model-provider-offers.seed';
import type { SchemaFixture } from '@api/seeds/reviewed-provider-rates-seed.types';
import {
  hasUnresolvedOpenapiRefs,
  inlineOpenapiInputSchema,
} from '@api/services/integrations/provider-schema/openapi-property.util';
import alibabaHappyWanOpenapi from '@api/services/prompt-builder/builders/replicate/fixtures/alibaba-happywan.schema.json';
import flux3Openapi from '@api/services/prompt-builder/builders/replicate/fixtures/flux-3-image.schema.json';
import googleNanoBanana3Openapi from '@api/services/prompt-builder/builders/replicate/fixtures/google-nano-banana-3.schema.json';
import ideogramOpenapi from '@api/services/prompt-builder/builders/replicate/fixtures/ideogram-4-5.schema.json';
import kling45Input from '@api/services/prompt-builder/builders/replicate/fixtures/kling-v4.5-preview.input.json';
import minimaxH3Openapi from '@api/services/prompt-builder/builders/replicate/fixtures/minimax-h3.schema.json';
import minimaxH3HighspeedOpenapi from '@api/services/prompt-builder/builders/replicate/fixtures/minimax-h3-highspeed.schema.json';
import minimaxH3LiteOpenapi from '@api/services/prompt-builder/builders/replicate/fixtures/minimax-h3-lite.schema.json';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ModelProvider } from '@genfeedai/contracts';
import {
  GPT_IMAGE_26_OFFERS,
  KLING_45_OFFER,
  LYRIA_PRO_OFFER,
  MEDIA_OFFERS,
} from '@genfeedai/contracts/constants';
import {
  hashReviewedRateSheetEntry,
  REVIEWED_RATE_SHEET_ENTRIES,
  type ReviewedRateSheetEntry,
} from '@genfeedai/pricing';
import type { Prisma } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { platformTenantProof } from '@libs/prisma/platform-scope';

export interface RateSeedLogger {
  warn(message: string): void;
}

/** Marks a contract the sheet wrote, as opposed to one an operator approved. */
export const RATE_SHEET_REVIEWER = 'rate-sheet';

export interface RateSeedOptions {
  /**
   * An operator re-applies the sheet on purpose ("Fix pricing"): the sheet
   * replaces whatever is reviewed now, including an operator's earlier
   * approval, and the contract records that operator as its reviewer.
   */
  reviewedBy?: string;
}

const FAL_VIDEO_OUTPUT = {
  type: 'object',
  properties: {
    video: {
      type: 'object',
      properties: { url: { type: 'string', format: 'uri' } },
      required: ['url'],
    },
    duration: { type: 'number' },
  },
  required: ['video', 'duration'],
};

const FAL_IMAGE_OUTPUT = {
  type: 'object',
  properties: {
    images: {
      type: 'array',
      items: {
        type: 'object',
        properties: { url: { type: 'string', format: 'uri' } },
        required: ['url'],
      },
    },
  },
  required: ['images'],
};

function falImageFixture(
  schemaFamily: string,
  input: Prisma.InputJsonObject,
): SchemaFixture {
  return {
    schemaFamily,
    openapi: {
      openapi: '3.1.0',
      components: { schemas: { Input: input, Output: FAL_IMAGE_OUTPUT } },
    },
  };
}

function falVideoFixture(
  schemaFamily: string,
  input: Prisma.InputJsonObject,
): SchemaFixture {
  return {
    schemaFamily,
    openapi: {
      openapi: '3.1.0',
      components: { schemas: { Input: input, Output: FAL_VIDEO_OUTPUT } },
    },
  };
}

/**
 * fal's GPT Image 2.6 text-to-image input (fal OpenAPI for both endpoints,
 * read 2026-12-11; the two are identical). fal's pricing list has no 2.6
 * endpoint, so no contract is ever observed and the sheet entries need a
 * shipped schema to be promoted. `quality` keeps only the four tiers the sheet
 * prices: fal also takes `xhigh` and `max`, which have no reviewed rate.
 */
const FAL_GPT_IMAGE_2_6_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    prompt: { type: 'string', minLength: 1, maxLength: 32000 },
    image_size: {
      type: 'string',
      enum: [
        'square_hd',
        'square',
        'portrait_4_3',
        'portrait_16_9',
        'landscape_4_3',
        'landscape_16_9',
        'auto',
      ],
      default: 'landscape_4_3',
    },
    quality: {
      type: 'string',
      enum: ['auto', 'low', 'medium', 'high'],
      default: 'high',
    },
  },
  required: ['prompt'],
};

/**
 * Discovery drafts a sync may turn on. An older manual disable can look exactly
 * like an untouched draft, so only these reviewed offers qualify.
 */
const ADOPTABLE_OFFERS = [
  { ...LYRIA_PRO_OFFER, category: 'music' },
  ...GPT_IMAGE_26_OFFERS.map((offer) => ({ ...offer, category: 'image' })),
  ...FAL_IMAGE_STANDBY_REGISTRATIONS.map(({ key, ...registration }) => ({
    ...registration,
    executionModelKey: key,
  })),
  { ...MEDIA_OFFERS.SEEDANCE_2_6, category: 'video' },
];

/** Input schemas the pre-sheet seeds shipped, for rows that have none yet. */
const SCHEMA_FIXTURES: Readonly<Record<string, SchemaFixture>> = {
  ...Object.fromEntries(
    MEDIA_OFFER_REGISTRATIONS.map(
      ({ endpoint, provider, schemaFamily, schema }) => {
        if (provider === 'fal')
          return [
            endpoint,
            (schemaFamily === 'image-text-v1'
              ? falImageFixture
              : falVideoFixture)(schemaFamily, schema),
          ];
        return [
          endpoint,
          {
            schemaFamily,
            openapi: {
              openapi: '3.1.0',
              components: {
                schemas: {
                  Input: schema,
                  Output: { type: 'string', format: 'uri' },
                },
              },
            },
          },
        ];
      },
    ),
  ),
  'heygen/heygen-video/text-to-video': {
    schemaFamily: 'video-text-v1',
    openapi: {
      openapi: '3.1.0',
      components: {
        schemas: {
          Input: {
            type: 'object',
            required: ['prompt'],
            properties: {
              prompt: { type: 'string', minLength: 1, maxLength: 32000 },
              image_url: { type: 'string', format: 'uri' },
              prompt_enhancement: { type: 'string', const: 'disabled' },
              duration: { type: 'integer', minimum: 5, maximum: 30 },
              resolution: {
                type: 'string',
                enum: ['480p', '768p', '1080p', '2k'],
              },
              seed: { type: 'integer', minimum: 0, maximum: 4294967295 },
              aspect_ratio: {
                type: 'string',
                enum: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
              },
            },
          },
          Output: { ...FAL_VIDEO_OUTPUT, required: ['video'] },
        },
      },
    },
  },
  // The fal adapter picks the image endpoint for either frame. Ship both
  // shapes so a fresh database can quote the fallback before discovery runs.
  'kling/v4.5-preview/text-to-video': {
    schemaFamily: 'video-text-v1',
    openapi: {
      openapi: '3.1.0',
      components: {
        schemas: {
          Input: {
            type: 'object',
            required: ['prompt'],
            properties: {
              prompt: { type: 'string', maxLength: 52000 },
              resolution: {
                type: 'string',
                enum: ['480p', '1080p'],
                default: '1080p',
              },
              duration: {
                type: 'integer',
                minimum: 3,
                maximum: 45,
                default: 10,
              },
              aspect_ratio: {
                type: 'string',
                enum: ['auto', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
              },
              enable_safety_checker: { type: 'boolean', default: true },
              start_image_url: { type: 'string', format: 'uri' },
              end_image_url: { type: 'string', format: 'uri' },
            },
          },
          Output: { ...FAL_VIDEO_OUTPUT, required: ['video'] },
        },
      },
    },
  },
  'fal-ai/lyria3/pro': {
    schemaFamily: 'music-text-v1',
    openapi: {
      openapi: '3.1.0',
      components: {
        schemas: {
          Input: {
            type: 'object',
            properties: {
              prompt: { type: 'string', minLength: 1 },
              image_url: { type: 'string', format: 'uri' },
              enable_safety_checker: { type: 'boolean', default: true },
            },
            required: ['prompt'],
          },
          Output: {
            type: 'object',
            properties: {
              audio: {
                type: 'object',
                properties: { url: { type: 'string', format: 'uri' } },
                required: ['url'],
              },
            },
            required: ['audio'],
          },
        },
      },
    },
  },
  [KLING_45_OFFER.endpoint]: {
    schemaFamily: 'replicate-video-v1',
    openapi: {
      openapi: '3.1.0',
      components: {
        schemas: {
          Input: kling45Input,
          Output: { type: 'string', title: 'Output', format: 'uri' },
        },
      },
    },
  },
  'alibaba/happywan': {
    openapi: alibabaHappyWanOpenapi,
    schemaFamily: 'replicate-video-v1',
  },
  'google/nano-banana-3': {
    openapi: googleNanoBanana3Openapi,
    schemaFamily: 'replicate-image-v1',
  },
  // https://replicate.com/black-forest-labs/flux-2-klein-4b/api/schema
  'black-forest-labs/flux-2-klein-4b': {
    schemaFamily: 'replicate-image-v1',
    openapi: {
      openapi: '3.1.0',
      components: {
        schemas: {
          Input: {
            type: 'object',
            required: ['prompt'],
            properties: {
              seed: { type: 'integer', nullable: true },
              images: {
                type: 'array',
                items: { type: 'string', format: 'uri' },
                default: [],
                maxItems: 5,
              },
              prompt: { type: 'string' },
              go_fast: { type: 'boolean', default: false },
              aspect_ratio: {
                enum: [
                  '1:1',
                  '16:9',
                  '9:16',
                  '3:2',
                  '2:3',
                  '4:3',
                  '3:4',
                  '5:4',
                  '4:5',
                  '21:9',
                  '9:21',
                  'match_input_image',
                ],
                type: 'string',
                default: '1:1',
              },
              output_format: {
                enum: ['webp', 'jpg', 'png'],
                type: 'string',
                default: 'jpg',
              },
              output_quality: {
                type: 'integer',
                default: 95,
                maximum: 100,
                minimum: 0,
              },
              output_megapixels: {
                enum: ['0.25', '0.5', '1', '2', '4'],
                type: 'string',
                default: '1',
              },
              disable_safety_checker: { type: 'boolean', default: false },
            },
          },
          Output: {
            type: 'array',
            items: { type: 'string', format: 'uri' },
            title: 'Output',
          },
        },
      },
    },
  },
  // https://replicate.com/black-forest-labs/flux-schnell/api/schema
  // A new installation must be able to review the platform offer before
  // its first prediction. Output is a list of screened file URLs.
  'black-forest-labs/flux-schnell': {
    schemaFamily: 'replicate-image-v1',
    openapi: {
      openapi: '3.1.0',
      components: {
        schemas: {
          Input: {
            type: 'object',
            properties: {
              prompt: { type: 'string', minLength: 1 },
              seed: { type: 'integer' },
              go_fast: { type: 'boolean', default: true },
              megapixels: { type: 'string', enum: ['1', '0.25'], default: '1' },
              aspect_ratio: {
                type: 'string',
                enum: [
                  '1:1',
                  '16:9',
                  '21:9',
                  '3:2',
                  '2:3',
                  '4:5',
                  '5:4',
                  '3:4',
                  '4:3',
                  '9:16',
                  '9:21',
                ],
                default: '1:1',
              },
              num_outputs: {
                type: 'integer',
                minimum: 1,
                maximum: 4,
                default: 1,
              },
              num_inference_steps: {
                type: 'integer',
                minimum: 1,
                maximum: 4,
                default: 4,
              },
              output_format: {
                type: 'string',
                enum: ['webp', 'jpg', 'png'],
                default: 'webp',
              },
              output_quality: {
                type: 'integer',
                minimum: 0,
                maximum: 100,
                default: 80,
              },
              disable_safety_checker: { type: 'boolean', default: false },
            },
            required: ['prompt'],
          },
          Output: { type: 'array', items: { type: 'string', format: 'uri' } },
        },
      },
    },
  },
  'alibaba/happy-wan/text-to-video': falVideoFixture(
    'video-text-v1',
    FAL_HAPPY_WAN_TEXT_INPUT_SCHEMA,
  ),
  'alibaba/happy-wan/image-to-video': falVideoFixture(
    'video-image-v1',
    FAL_HAPPY_WAN_IMAGE_INPUT_SCHEMA,
  ),
  'alibaba/happy-wan/reference-to-video': falVideoFixture(
    'video-reference-v1',
    FAL_HAPPY_WAN_REFERENCE_INPUT_SCHEMA,
  ),
  'openai/gpt-image-2.6/flare/text-to-image': falImageFixture(
    'image-text-v1',
    FAL_GPT_IMAGE_2_6_INPUT_SCHEMA,
  ),
  'openai/gpt-image-2.6/sunburst/text-to-image': falImageFixture(
    'image-text-v1',
    FAL_GPT_IMAGE_2_6_INPUT_SCHEMA,
  ),
  ...Object.fromEntries(
    GPT_IMAGE_26_OFFERS.map(({ endpoint }) => [
      endpoint,
      {
        schemaFamily: 'replicate-image-v1',
        openapi: {
          openapi: '3.1.0',
          components: {
            schemas: {
              Input: REPLICATE_GPT_IMAGE_2_6_INPUT_SCHEMA,
              Output: {
                type: 'array',
                items: { type: 'string', format: 'uri' },
              },
            },
          },
        },
      },
    ]),
  ),
  ...Object.fromEntries(
    FAL_IMAGE_STANDBY_REGISTRATIONS.map(
      ({ endpoint, schemaFamily, schema }) => [
        endpoint,
        falImageFixture(schemaFamily, schema),
      ],
    ),
  ),
  'fal-ai/flux/schnell': falImageFixture(
    'image-text-v1',
    FAL_FLUX_SCHNELL_INPUT_SCHEMA,
  ),
  'fal-ai/flux-2/klein/4b': falImageFixture(
    'image-text-v1',
    FAL_FLUX_2_KLEIN_4B_INPUT_SCHEMA,
  ),
  'fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video': falVideoFixture(
    'video-image-v1',
    FAL_HAILUO_23_FAST_INPUT_SCHEMA,
  ),
  'fal-ai/sync-lipsync/v2': falVideoFixture(
    'video-lipsync-v1',
    FAL_SYNC_LIPSYNC_V2_INPUT_SCHEMA,
  ),
  'black-forest-labs/flux-3-image': {
    openapi: flux3Openapi,
    schemaFamily: 'flux-3-image-v1',
  },
  'black-forest-labs/flux-3-image-edit': {
    openapi: flux3Openapi,
    schemaFamily: 'flux-3-image-v1',
  },
  'ideogram-ai/ideogram-4-5': {
    openapi: ideogramOpenapi,
    schemaFamily: 'ideogram-image-edit-v1',
  },
  // Replicate exposes no version, so no OpenAPI document is ever observed.
  'minimax/h3': {
    openapi: minimaxH3Openapi,
    schemaFamily: 'replicate-video-v1',
  },
  'minimax/h3-lite': {
    openapi: minimaxH3LiteOpenapi,
    schemaFamily: 'replicate-video-v1',
  },
  'minimax/h3-highspeed': {
    openapi: minimaxH3HighspeedOpenapi,
    schemaFamily: 'replicate-video-v1',
  },
  ...ELEVENLABS_SCHEMA_FIXTURES,
  ...FAL_REALTIME_SCHEMA_FIXTURES,
  ...FLIQ_SCHEMA_FIXTURES,
  ...HEYGEN_SCHEMA_FIXTURES,
  ...HIGGSFIELD_SCHEMA_FIXTURES,
  ...TRELLIS_SCHEMA_FIXTURES,
};

function conditionalDimensions(
  entry: ReviewedRateSheetEntry,
): Record<string, Array<string | number | boolean>> {
  const dimensions: Record<string, Array<string | number | boolean>> = {};
  for (const rate of entry.rates)
    for (const [key, value] of Object.entries(rate.when)) {
      const values = dimensions[key] ?? [];
      if (!values.includes(value)) values.push(value);
      dimensions[key] = values;
    }
  return dimensions;
}

function isEmptySchema(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === 'object' && Object.keys(value).length === 0)
  );
}

/**
 * Seed one sheet entry as an approved contract whose version is the rate
 * hash. Idempotent: identical rates leave the row alone. Never overwrites a
 * contract an operator approved at or after the sheet's verification date.
 */
async function seedEntry(
  prisma: PrismaService,
  entry: ReviewedRateSheetEntry,
  logger?: RateSeedLogger,
  options: RateSeedOptions = {},
): Promise<boolean> {
  // tenant-scope-ignore: the rate sheet seeds the platform-wide registry (organizationId null) rows only; platformTenantProof() tells the CLOUD guard whose request an admin repair is
  const model = await prisma.model.findFirst({
    select: {
      endpoint: true,
      hasAudioToggle: true,
      hasResolutionOptions: true,
      id: true,
      isFree: true,
      key: true,
      provider: true,
      providerInputSchema: true,
      isActive: true,
      isDiscovered: true,
      operatorOverriddenFields: true,
      reviewStatus: true,
      reviewedProviderContractVersion: true,
    },
    where: {
      AND: platformTenantProof(),
      isDeleted: false,
      OR: [{ endpoint: entry.endpoint }, { key: entry.endpoint }],
      organizationId: null,
      provider: entry.provider,
    },
  });
  if (!model) return false;

  const adoptable = ADOPTABLE_OFFERS.find(
    (offer) =>
      model.key === offer.executionModelKey &&
      model.endpoint === offer.endpoint &&
      model.provider === offer.provider &&
      entry.endpoint === model.endpoint &&
      entry.provider === model.provider,
  );
  if (adoptable && model.reviewStatus === 'rejected') return false;

  const endpoint = model.endpoint || entry.endpoint;
  const version = hashReviewedRateSheetEntry(entry);
  const isForced = options.reviewedBy !== undefined;
  // First curation must claim a discovery draft in the same write that
  // approves its rates. Later, an inactive approval cannot be distinguished
  // from a deliberate operator disable, even if it has no named reviewer.
  // Lyria is the exception: a release approved its rates before drafts were
  // adopted, which left it off with nobody having decided that.
  const isLeftOff =
    model.key === LYRIA_PRO_OFFER.executionModelKey &&
    model.reviewStatus === 'approved' &&
    model.reviewedProviderContractVersion === version &&
    !model.isActive &&
    model.operatorOverriddenFields.length === 0;
  const adoptDraft =
    adoptable !== undefined &&
    !isForced &&
    model.isDiscovered &&
    (isLeftOff ||
      (model.reviewStatus === 'pending' &&
        (model.reviewedProviderContractVersion === null ||
          model.reviewedProviderContractVersion === version)));

  const fliqSchema =
    entry.provider === 'fliq' ? FLIQ_SCHEMA_FIXTURES[endpoint] : undefined;
  const refreshFliq = Boolean(
    fliqSchema &&
      isRecord(model.providerInputSchema) &&
      model.providerInputSchema.$id === fliqSchema.schemaFamily &&
      !isDeepStrictEqual(
        model.providerInputSchema,
        fliqSchema.openapi.components.schemas.Input,
      ),
  );
  if (
    model.reviewedProviderContractVersion === version &&
    !isForced &&
    !refreshFliq &&
    !adoptDraft
  )
    return false;

  if (model.reviewedProviderContractVersion && !isForced && !adoptDraft) {
    const reviewed = await prisma.modelProviderContract.findUnique({
      where: {
        provider_endpoint_version: {
          endpoint,
          provider: entry.provider,
          version: model.reviewedProviderContractVersion,
        },
      },
    });
    const parsed = reviewed
      ? parseContractReviewedPricing(
          { endpoint, isFree: model.isFree, provider: entry.provider },
          reviewed,
        )
      : null;
    // The reviewed contract already charges these rates.
    if (parsed && hashReviewedRateSheetEntry(parsed) === version) {
      if (
        !refreshFliq ||
        reviewed?.reviewedBy !== RATE_SHEET_REVIEWER ||
        (!isDeepStrictEqual(reviewed.inputSchema, model.providerInputSchema) &&
          !isDeepStrictEqual(
            reviewed.inputSchema,
            fliqSchema?.openapi.components.schemas.Input,
          ))
      )
        return false;
    }
    // An independently approved Kling row can predate the first sheet entry.
    // Association must not replace its tariff, even when it was approved earlier.
    if (
      endpoint === KLING_45_OFFER.endpoint &&
      reviewed?.reviewedBy &&
      reviewed.reviewedBy !== RATE_SHEET_REVIEWER
    )
      return false;
    // An operator approved something at or after the sheet's date.
    if (
      reviewed?.reviewedBy &&
      reviewed.reviewedBy !== RATE_SHEET_REVIEWER &&
      reviewed.reviewedAt &&
      reviewed.reviewedAt.getTime() >= Date.parse(entry.verifiedAt)
    )
      return false;
  }

  const fixture =
    entry.provider === 'beatapi'
      ? BEATAPI_SCHEMA_FIXTURES[entry.endpoint]
      : SCHEMA_FIXTURES[entry.endpoint];
  // Fliq input schemas ship with the rate sheet, so a refresh replaces the
  // stored schema instead of keeping it.
  const hasSchema =
    !isEmptySchema(model.providerInputSchema) && !refreshFliq && !adoptDraft;
  // A contract is never promoted without an output schema: take it from the
  // shipped fixture, else from the latest provider contract observed for this
  // endpoint. With neither the model stays red.
  const observed = fixture
    ? []
    : await prisma.modelProviderContract.findMany({
        orderBy: { lastSeenAt: 'desc' },
        take: 20,
        where: { endpoint, provider: entry.provider },
      });
  const usableObserved =
    observed.find((candidate) => !isEmptySchema(candidate.outputSchema)) ??
    null;
  const outputSchema = fixture
    ? (fixture.openapi.components.schemas.Output as Prisma.InputJsonValue)
    : (usableObserved?.outputSchema as Prisma.InputJsonValue | undefined);
  if (outputSchema === undefined || isEmptySchema(outputSchema)) {
    await prisma.model.updateMany({
      data: {
        providerSyncFailedAt: new Date(),
        providerSyncFailureCode: 'rates_unavailable:missing output schema',
        providerSyncStatus: 'failed',
      },
      where: {
        AND: platformTenantProof(),
        id: model.id,
        isDeleted: false,
        organizationId: null,
      },
    });
    logger?.warn(
      `Rate sheet entry ${entry.endpoint} not promoted: missing output schema`,
    );
    return false;
  }
  // The stored schema keeps enums inline: the OpenAPI document its `allOf`
  // refs point into is not stored on the model row.
  const sourceOpenapi = fixture?.openapi ?? usableObserved?.openapi;
  const inline = (schema: unknown): Prisma.InputJsonValue =>
    (isRecord(schema) && isRecord(sourceOpenapi)
      ? inlineOpenapiInputSchema(schema, sourceOpenapi)
      : schema) as Prisma.InputJsonValue;
  const storedNeedsInline =
    hasSchema && hasUnresolvedOpenapiRefs(model.providerInputSchema);
  const inputSchema: Prisma.InputJsonValue = hasSchema
    ? storedNeedsInline
      ? inline(model.providerInputSchema)
      : (model.providerInputSchema as Prisma.InputJsonValue)
    : fixture
      ? inline(fixture.openapi.components.schemas.Input)
      : !isEmptySchema(usableObserved?.inputSchema)
        ? inline(usableObserved?.inputSchema)
        : {};
  const schemaRecord: Record<string, unknown> =
    typeof inputSchema === 'object' &&
    inputSchema !== null &&
    !Array.isArray(inputSchema)
      ? (inputSchema as Record<string, unknown>)
      : {};
  const rawProperties = schemaRecord.properties;
  const properties: Record<string, unknown> =
    typeof rawProperties === 'object' &&
    rawProperties !== null &&
    !Array.isArray(rawProperties)
      ? (rawProperties as Record<string, unknown>)
      : {};
  const priced = new Set(entry.rates.flatMap((rate) => Object.keys(rate.when)));
  const invariantSelectors =
    entry.invariantSelectors ??
    deriveRequiredSelectorKeys(properties, model).filter(
      (key) => !priced.has(key),
    );
  const single = entry.rates.length === 1 ? entry.rates[0] : undefined;
  const verifiedAt = new Date(entry.verifiedAt);
  const reviewedAt = isForced ? new Date() : verifiedAt;
  const pricing = {
    currency: 'USD',
    rates: entry.rates,
    ...(entry.variantRules ? { variantRules: entry.variantRules } : {}),
    source: 'provider-model-page',
    sourceUrl: entry.sourceUrl,
    verifiedAt: entry.verifiedAt,
    ...(invariantSelectors.length ? { invariantSelectors } : {}),
  } as unknown as Prisma.InputJsonValue;

  const identity = { endpoint, provider: entry.provider, version };
  const refreshed = {
    ...(refreshFliq && fliqSchema
      ? { inputSchema, openapi: fliqSchema.openapi }
      : {}),
    pricing,
    reviewStatus: 'approved',
    reviewedAt,
    reviewedBy: options.reviewedBy ?? RATE_SHEET_REVIEWER,
  };
  const contract = await prisma.modelProviderContract.upsert({
    create: {
      billingUnit: entry.rates[0]?.unit ?? null,
      conditionalDimensions: conditionalDimensions(
        entry,
      ) as Prisma.InputJsonValue,
      currency: 'USD',
      discoveredAt: verifiedAt,
      endpoint,
      inputSchema,
      lastSeenAt: verifiedAt,
      mappingStatus: 'supported',
      modelId: model.id,
      openapi: (fixture?.openapi ??
        usableObserved?.openapi ??
        {}) as Prisma.InputJsonValue,
      openapiVersion:
        fixture?.openapi.openapi ?? usableObserved?.openapiVersion ?? null,
      outputSchema,
      pricing,
      pricingType:
        single && Object.keys(single.when).length === 0
          ? 'flat'
          : 'conditional',
      provider: entry.provider,
      reviewStatus: 'approved',
      reviewedAt,
      reviewedBy: options.reviewedBy ?? RATE_SHEET_REVIEWER,
      schemaFamily:
        fixture?.schemaFamily ?? usableObserved?.schemaFamily ?? 'rate-sheet',
      unitPrice: single ? String(single.unitPriceUsd) : null,
      unitPriceMicros: single
        ? BigInt(Math.round(single.unitPriceUsd * 1_000_000))
        : null,
      version,
    },
    // Re-applying the sheet also repairs a contract whose stored invariants
    // went stale because the provider schema gained a toggle after seeding.
    update: isForced ? refreshed : {},
    where: { provider_endpoint_version: identity },
  });
  if (adoptDraft) {
    const stored = parseContractReviewedPricing(
      { endpoint, isFree: model.isFree, provider: entry.provider },
      contract,
    );
    if (
      contract.reviewedBy !== RATE_SHEET_REVIEWER ||
      !stored ||
      hashReviewedRateSheetEntry(stored) !== version
    )
      return false;
  }
  // The reviewer is matched in the write itself: an operator may have approved
  // this contract since it was read, and a schema refresh never replaces that.
  if (refreshFliq && !isForced) {
    // sql-risk-audit: ignore bulk-write-tenant-review -- ModelProviderContract is platform catalog data with no tenant column; the unique provider/endpoint/version key bounds this compare-and-set to one row.
    const updated = await prisma.modelProviderContract.updateMany({
      data: refreshed,
      where: {
        ...identity,
        OR: [{ reviewedBy: null }, { reviewedBy: RATE_SHEET_REVIEWER }],
      },
    });
    if (updated.count !== 1) {
      logger?.warn(
        `Rate sheet entry ${entry.endpoint} skipped: an operator reviewed the contract`,
      );
      return false;
    }
  }
  const conditions: Prisma.ModelWhereInput[] = platformTenantProof();
  if (adoptable) conditions.push({ reviewStatus: model.reviewStatus });
  if (adoptDraft)
    conditions.push({
      key: model.key,
      endpoint,
      provider: entry.provider,
      isActive: false,
      isDefault: false,
      isLegacy: false,
      lifecycle: 'AVAILABLE',
      isDiscovered: true,
      // Do not clear a newer observation awaiting review on a priced draft.
      ...(model.reviewedProviderContractVersion
        ? { pendingProviderContractVersion: null }
        : {}),
      reviewedAt: null,
      rejectionReason: null,
      reviewedBy: null,
      operatorOverriddenFields: { isEmpty: true },
      providerContracts: {
        some: {
          ...identity,
          pricing: { equals: contract.pricing as Prisma.InputJsonValue },
          mappingStatus: 'supported',
          reviewStatus: 'approved',
          reviewedBy: RATE_SHEET_REVIEWER,
        },
      },
    });
  // Compare-and-set on the pointer we read: if an operator approved something
  // since, the sheet does not overwrite it.
  const promoted = await prisma.model.updateMany({
    data: {
      endpoint,
      ...(adoptDraft
        ? {
            isActive: true,
            isPublic: false,
            isDiscovered: false,
            category: adoptable.category,
            pricingType: 'conditional',
          }
        : {}),
      ...(hasSchema || !fixture
        ? {}
        : {
            providerInputSchema: inputSchema,
            providerSchemaFamily: fixture.schemaFamily,
          }),
      ...(storedNeedsInline ? { providerInputSchema: inputSchema } : {}),
      // A candidate read before this promotion was compared with the contract
      // it replaces (or with none), so it is not a change to the new rates.
      // The next refresh reads the provider again and raises a real one.
      pendingProviderContractVersion: null,
      providerSyncStatus: 'fresh',
      reviewedProviderContractVersion: version,
      reviewStatus: 'approved',
      ...(isForced
        ? {
            providerSyncFailedAt: null,
            providerSyncFailureCode: null,
            reviewedAt,
            reviewedBy: options.reviewedBy,
          }
        : {}),
    },
    where: {
      AND: conditions,
      id: model.id,
      isDeleted: false,
      organizationId: null,
      reviewedProviderContractVersion: model.reviewedProviderContractVersion,
    },
  });
  if (promoted.count !== 1) {
    logger?.warn(
      `Rate sheet entry ${entry.endpoint} skipped: the reviewed contract changed during seeding`,
    );
    return false;
  }
  return true;
}

/**
 * Seed the checked-in rate sheet (public provider list prices) as approved
 * contracts, replacing the hand-written per-model seeds. Returns how many rows
 * were written.
 */
export async function seedReviewedProviderRates(
  prisma: PrismaService,
  entries: readonly ReviewedRateSheetEntry[] = REVIEWED_RATE_SHEET_ENTRIES,
  logger?: RateSeedLogger,
  options: RateSeedOptions = {},
): Promise<number> {
  let written = 0;
  for (const entry of entries)
    if (
      entry.provider === 'beatapi' ||
      entry.provider === 'fliq' ||
      entry.provider === ModelProvider.REPLICATE ||
      entry.provider === ModelProvider.FAL ||
      entry.provider === ModelProvider.HEYGEN ||
      entry.provider === ModelProvider.HIGGSFIELD ||
      entry.provider === ModelProvider.ELEVENLABS
    )
      if (await seedEntry(prisma, entry, logger, options)) written += 1;
  return written;
}
