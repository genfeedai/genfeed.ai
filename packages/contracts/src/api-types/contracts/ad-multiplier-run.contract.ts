import { z } from 'zod';
import { contentLanguageSchema } from './content-language.contract';

export const AD_MULTIPLIER_RUN_CONTRACT = 'ad-multiplier-run';

/**
 * Every version's credit hold is keyed `ad-multiplier-<runId>-<versionId>`, so
 * the hold can be traced back to the version that owns it.
 */
export const AD_MULTIPLIER_SOURCE_ACTION_PREFIX = 'ad-multiplier-';

/** Most versions one run makes. */
export const AD_MULTIPLIER_MAX_VERSIONS = 12;

/** The person already in the video, as opposed to an avatar's picture. */
export const AD_MULTIPLIER_ORIGINAL_LOOK = 'original';

const assetIdSchema = z.string().trim().min(1).max(100);
const creditsSchema = z.number().finite().nonnegative();
const billingModeSchema = z.enum(['platform', 'byok']);

/** Something besides the person and the language that every version changes. */
export const adMultiplierChangeSchema = z
  .object({
    kind: z.enum(['product', 'clothing', 'setting']),
    instruction: z.string().trim().min(1).max(500),
    imageId: assetIdSchema.optional(),
  })
  .strict();

/** A person to put in the video, and the voice that person speaks with. */
export const adMultiplierAvatarSchema = z
  .object({
    imageId: assetIdSchema,
    /** A saved voice. Without one the avatar keeps the original's voice. */
    voiceId: assetIdSchema.optional(),
  })
  .strict();

/**
 * What a person picks: avatars and languages, multiplied. Every avatar also
 * exists in the original language, because its translations start from it.
 */
export const adMultiplierSelectionSchema = z
  .object({
    sourceVideoId: assetIdSchema,
    avatars: z.array(adMultiplierAvatarSchema).max(AD_MULTIPLIER_MAX_VERSIONS),
    /** Whether the original person is kept in the combinations. */
    hasOriginalPerson: z.boolean(),
    /** Languages to translate into, without the one already spoken. */
    languages: z.array(contentLanguageSchema).max(AD_MULTIPLIER_MAX_VERSIONS),
    changes: z.array(adMultiplierChangeSchema).max(3).default([]),
    /** Overrides the default: the model that made the original. */
    modelKey: z.string().trim().min(1).max(255).optional(),
  })
  .strict()
  .refine(
    (input) =>
      new Set(input.avatars.map((avatar) => avatar.imageId)).size ===
        input.avatars.length &&
      new Set(input.languages).size === input.languages.length &&
      new Set(input.changes.map((change) => change.kind)).size ===
        input.changes.length,
    'Pick each avatar, language and change once.',
  )
  .refine(
    (input) => input.hasOriginalPerson || input.avatars.length > 0,
    'Keep the original person or pick an avatar.',
  );

/** Why the edits use the model they use. */
export const adMultiplierModelReasonSchema = z.enum([
  'same_as_original',
  'chosen',
  'original_is_upload',
  'original_model_cannot_edit',
]);

export const adMultiplierModelSchema = z
  .object({
    modelKey: z.string().min(1).max(255),
    reason: adMultiplierModelReasonSchema,
    resolution: z.string().min(1).max(40),
  })
  .strict();

export const adMultiplierVersionKindSchema = z.enum(['edit', 'translation']);

const versionPlanShape = {
  kind: adMultiplierVersionKindSchema,
  /** An avatar picture's id, or `original`. */
  lookId: assetIdSchema,
  /** Null for the language the original already speaks. */
  language: contentLanguageSchema.nullable(),
  /** The most this version can cost. */
  credits: creditsSchema,
  billingMode: billingModeSchema,
};

export const adMultiplierQuoteSchema = z
  .object({
    /** Null when every version is a translation. */
    model: adMultiplierModelSchema.nullable(),
    versions: z
      .array(z.object(versionPlanShape).strict())
      .min(1)
      .max(AD_MULTIPLIER_MAX_VERSIONS),
    total: creditsSchema,
    /** Binds a start to this selection, model and price. */
    inputHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

/**
 * The supplier accounts versions can run on now. Languages need HeyGen; a new
 * voice needs the supplier it was made with.
 */
export const adMultiplierAccountsSchema = z
  .object({ hasElevenLabs: z.boolean(), hasHeyGen: z.boolean() })
  .strict();

export const startAdMultiplierSchema = z
  .object({
    clientRequestId: z.string().uuid(),
    inputHash: z.string().regex(/^[a-f0-9]{64}$/),
    selection: adMultiplierSelectionSchema,
  })
  .strict();

export const adMultiplierVersionSchema = z
  .object({
    ...versionPlanShape,
    id: z.string().uuid(),
    /** `pending` also covers a translation that waits for its avatar. */
    state: z.enum(['pending', 'submitted', 'ready', 'failed']),
    billing: z.enum(['none', 'reserved', 'settled', 'released']),
    assetId: assetIdSchema.optional(),
    errorCode: z.string().max(200).optional(),
    isKept: z.boolean(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const adMultiplierRunSchema = z
  .object({
    id: z.string().min(1),
    organizationId: z.string().min(1),
    brandId: z.string().min(1),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    selection: adMultiplierSelectionSchema,
    model: adMultiplierModelSchema.nullable(),
    versions: z.array(adMultiplierVersionSchema).min(1),
  })
  .strict();

export const listAdMultiplierRunsSchema = z
  .object({ sourceVideoId: assetIdSchema })
  .strict();

/** Accepts the price of making one version again. */
export const retryAdMultiplierVersionSchema = z
  .object({ credits: creditsSchema })
  .strict();

export const keepAdMultiplierVersionSchema = z
  .object({ isKept: z.boolean() })
  .strict();

export type AdMultiplierAccounts = z.infer<typeof adMultiplierAccountsSchema>;
export type AdMultiplierChange = z.infer<typeof adMultiplierChangeSchema>;
export type AdMultiplierSelection = z.infer<typeof adMultiplierSelectionSchema>;
export type AdMultiplierModel = z.infer<typeof adMultiplierModelSchema>;
export type AdMultiplierQuote = z.infer<typeof adMultiplierQuoteSchema>;
export type AdMultiplierVersion = z.infer<typeof adMultiplierVersionSchema>;
export type AdMultiplierRun = z.infer<typeof adMultiplierRunSchema>;
