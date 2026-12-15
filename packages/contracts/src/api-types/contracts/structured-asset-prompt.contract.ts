/**
 * Canonical structured asset prompt contract.
 *
 * One discriminated schema shared by Image, Video, Music and Voice generation
 * across Studio, API, Agent/MCP, Workflows and Learning. Prompts are stored,
 * enhanced, edited and displayed as structured categories, then deterministically
 * compiled into model-safe wire prompts (zero XML/JSON/header leakage).
 */

import { z } from 'zod';

export const STRUCTURED_PROMPT_ASSET_TYPES = [
  'image',
  'video',
  'music',
  'voice',
] as const;

export type StructuredPromptAssetType =
  (typeof STRUCTURED_PROMPT_ASSET_TYPES)[number];

export const STRUCTURED_PROMPT_SLOT_SOURCES = [
  'user',
  'brand',
  'enhanced',
] as const;

export type StructuredPromptSlotSource =
  (typeof STRUCTURED_PROMPT_SLOT_SOURCES)[number];

export const MAX_STRUCTURED_SLOT_CHARS = 400;
export const MAX_STRUCTURED_LIST_ITEMS = 12;
export const MAX_VOICE_SCRIPT_CHARS = 5000;

export const structuredPromptAssetTypeSchema = z.enum(
  STRUCTURED_PROMPT_ASSET_TYPES,
);

export const structuredPromptSlotSourceSchema = z.enum(
  STRUCTURED_PROMPT_SLOT_SOURCES,
);

export const structuredPromptSlotProvenanceSchema = z.record(
  z.string().min(1).max(64),
  structuredPromptSlotSourceSchema,
);

export type StructuredPromptSlotProvenance = Partial<
  Record<string, StructuredPromptSlotSource>
>;

const slotTextSchema = z.string().trim().min(1).max(MAX_STRUCTURED_SLOT_CHARS);
const slotListSchema = z
  .array(slotTextSchema)
  .min(1)
  .max(MAX_STRUCTURED_LIST_ITEMS);

/**
 * Voice scripts preserve exact internal whitespace, punctuation and line breaks
 * because TTS models use them for cadence and verbatim legal/ad copy must stay
 * intact.
 */
const voiceScriptSchema = z
  .string()
  .min(1)
  .max(MAX_VOICE_SCRIPT_CHARS)
  .refine((value) => value.trim().length > 0, {
    message: 'Voice script must contain non-whitespace text',
  });

export const imageStructuredPromptSchema = z
  .object({
    action: slotTextSchema.optional(),
    assetType: z.literal('image'),
    avoid: slotListSchema.optional(),
    camera: slotTextSchema.optional(),
    constraints: slotTextSchema.optional(),
    continuity: slotTextSchema.optional(),
    intent: slotTextSchema.optional(),
    layout: slotTextSchema.optional(),
    lens: slotTextSchema.optional(),
    lighting: slotTextSchema.optional(),
    mood: slotTextSchema.optional(),
    scale: slotTextSchema.optional(),
    scene: slotTextSchema.optional(),
    style: slotTextSchema.optional(),
    subject: slotTextSchema.optional(),
    theme: slotTextSchema.optional(),
    visibleText: slotTextSchema.optional(),
  })
  .strict();

export const videoStructuredPromptSchema = z
  .object({
    action: slotTextSchema.optional(),
    assetType: z.literal('video'),
    avoid: slotListSchema.optional(),
    camera: slotTextSchema.optional(),
    cameraMovement: slotTextSchema.optional(),
    constraints: slotTextSchema.optional(),
    continuity: slotTextSchema.optional(),
    intent: slotTextSchema.optional(),
    layout: slotTextSchema.optional(),
    lens: slotTextSchema.optional(),
    lighting: slotTextSchema.optional(),
    mood: slotTextSchema.optional(),
    pacing: slotTextSchema.optional(),
    scale: slotTextSchema.optional(),
    scene: slotTextSchema.optional(),
    sounds: slotListSchema.optional(),
    speech: slotTextSchema.optional(),
    style: slotTextSchema.optional(),
    subject: slotTextSchema.optional(),
    theme: slotTextSchema.optional(),
  })
  .strict();

export const musicStructuredPromptSchema = z
  .object({
    assetType: z.literal('music'),
    avoid: slotListSchema.optional(),
    genre: slotTextSchema.optional(),
    instruments: slotListSchema.optional(),
    intent: slotTextSchema.optional(),
    mood: slotTextSchema.optional(),
    structure: slotTextSchema.optional(),
    tempo: slotTextSchema.optional(),
    vocals: slotTextSchema.optional(),
  })
  .strict();

export const voiceStructuredPromptSchema = z
  .object({
    assetType: z.literal('voice'),
    delivery: slotTextSchema.optional(),
    emphasis: slotListSchema.optional(),
    intent: slotTextSchema.optional(),
    isVerbatim: z.boolean().default(true),
    pacing: slotTextSchema.optional(),
    script: voiceScriptSchema,
  })
  .strict();

export const canonicalStructuredPromptSchema = z.discriminatedUnion(
  'assetType',
  [
    imageStructuredPromptSchema,
    videoStructuredPromptSchema,
    musicStructuredPromptSchema,
    voiceStructuredPromptSchema,
  ],
);

export type ImageStructuredPrompt = z.infer<typeof imageStructuredPromptSchema>;
export type VideoStructuredPrompt = z.infer<typeof videoStructuredPromptSchema>;
export type MusicStructuredPrompt = z.infer<typeof musicStructuredPromptSchema>;
export type VoiceStructuredPrompt = z.infer<typeof voiceStructuredPromptSchema>;
export type CanonicalStructuredPrompt = z.infer<
  typeof canonicalStructuredPromptSchema
>;

export interface StructuredPromptJsonSchemaSpec {
  name: string;
  schema: Record<string, unknown>;
  strict: true;
}

const STRING_PROPERTY = { type: 'string' } as const;
const NULLABLE_STRING_PROPERTY = { type: ['string', 'null'] } as const;
const NULLABLE_STRING_ARRAY_PROPERTY = {
  items: { type: 'string' },
  type: ['array', 'null'],
} as const;

/** A professional term the enhancer used and the user words it translates. */
export interface ReportedVocabularyTerm {
  heard: string;
  term: string;
}

/**
 * Enhancer output only. It explains the rewrite and is not a prompt slot, so
 * it is read apart from the canonical prompt and never compiled.
 */
const VOCABULARY_PROPERTY = {
  items: {
    additionalProperties: false,
    properties: { heard: STRING_PROPERTY, term: STRING_PROPERTY },
    required: ['heard', 'term'],
    type: 'object',
  },
  type: ['array', 'null'],
} as const;

function buildStrictObjectSchema(
  name: string,
  assetType: StructuredPromptAssetType,
  properties: Record<string, Record<string, unknown>>,
): StructuredPromptJsonSchemaSpec {
  const fullProperties = {
    assetType: { const: assetType, type: 'string' },
    ...properties,
  };
  return {
    name,
    schema: {
      additionalProperties: false,
      properties: fullProperties,
      required: Object.keys(fullProperties),
      type: 'object',
    },
    strict: true,
  };
}

/**
 * OpenRouter / OpenAI strict `json_schema` specs for structured prompt
 * enhancement. Every optional field is nullable + required per strict-mode
 * JSON Schema rules; normalization drops null/empty values before storage.
 */
export const STRUCTURED_PROMPT_JSON_SCHEMAS: Readonly<
  Record<StructuredPromptAssetType, StructuredPromptJsonSchemaSpec>
> = {
  image: buildStrictObjectSchema('structured_image_prompt', 'image', {
    action: NULLABLE_STRING_PROPERTY,
    avoid: NULLABLE_STRING_ARRAY_PROPERTY,
    camera: NULLABLE_STRING_PROPERTY,
    constraints: NULLABLE_STRING_PROPERTY,
    continuity: NULLABLE_STRING_PROPERTY,
    intent: NULLABLE_STRING_PROPERTY,
    layout: NULLABLE_STRING_PROPERTY,
    lens: NULLABLE_STRING_PROPERTY,
    lighting: NULLABLE_STRING_PROPERTY,
    mood: NULLABLE_STRING_PROPERTY,
    scale: NULLABLE_STRING_PROPERTY,
    scene: NULLABLE_STRING_PROPERTY,
    style: NULLABLE_STRING_PROPERTY,
    subject: STRING_PROPERTY,
    theme: NULLABLE_STRING_PROPERTY,
    visibleText: NULLABLE_STRING_PROPERTY,
    vocabulary: VOCABULARY_PROPERTY,
  }),
  music: buildStrictObjectSchema('structured_music_prompt', 'music', {
    avoid: NULLABLE_STRING_ARRAY_PROPERTY,
    genre: STRING_PROPERTY,
    instruments: NULLABLE_STRING_ARRAY_PROPERTY,
    intent: NULLABLE_STRING_PROPERTY,
    mood: NULLABLE_STRING_PROPERTY,
    structure: NULLABLE_STRING_PROPERTY,
    tempo: NULLABLE_STRING_PROPERTY,
    vocals: NULLABLE_STRING_PROPERTY,
  }),
  video: buildStrictObjectSchema('structured_video_prompt', 'video', {
    action: STRING_PROPERTY,
    avoid: NULLABLE_STRING_ARRAY_PROPERTY,
    camera: NULLABLE_STRING_PROPERTY,
    cameraMovement: NULLABLE_STRING_PROPERTY,
    constraints: NULLABLE_STRING_PROPERTY,
    continuity: NULLABLE_STRING_PROPERTY,
    intent: NULLABLE_STRING_PROPERTY,
    layout: NULLABLE_STRING_PROPERTY,
    lens: NULLABLE_STRING_PROPERTY,
    lighting: NULLABLE_STRING_PROPERTY,
    mood: NULLABLE_STRING_PROPERTY,
    pacing: NULLABLE_STRING_PROPERTY,
    scale: NULLABLE_STRING_PROPERTY,
    scene: NULLABLE_STRING_PROPERTY,
    sounds: NULLABLE_STRING_ARRAY_PROPERTY,
    speech: NULLABLE_STRING_PROPERTY,
    style: NULLABLE_STRING_PROPERTY,
    subject: STRING_PROPERTY,
    theme: NULLABLE_STRING_PROPERTY,
    vocabulary: VOCABULARY_PROPERTY,
  }),
  voice: buildStrictObjectSchema('structured_voice_prompt', 'voice', {
    delivery: NULLABLE_STRING_PROPERTY,
    emphasis: NULLABLE_STRING_ARRAY_PROPERTY,
    intent: NULLABLE_STRING_PROPERTY,
    isVerbatim: { type: 'boolean' },
    pacing: NULLABLE_STRING_PROPERTY,
    script: STRING_PROPERTY,
  }),
};

export function getStructuredPromptJsonSchema(
  assetType: StructuredPromptAssetType,
): StructuredPromptJsonSchemaSpec {
  return STRUCTURED_PROMPT_JSON_SCHEMAS[assetType];
}
