import {
  readDurations,
  readMaxItems,
} from '@api/services/integrations/provider-schema/provider-model-capabilities.util';
import type { PromptBuilderParams } from '@api/services/prompt-builder/interfaces/prompt-builder-params.interface';
import type { GenericVideoInput } from '@api/services/prompt-builder/interfaces/replicate-input.interface';
import type { ReplicateModelSchema } from '@api/services/prompt-builder/interfaces/replicate-schema.interface';
import { resolveModelSchema } from '@api/services/prompt-builder/utils/replicate-schema.util';
import { calculateAspectRatio } from '@genfeedai/helpers';

/** Single-image first-frame fields, in order of preference. */
const FIRST_FRAME_FIELDS = [
  'first_frame_image',
  'start_image',
  'first_frame_url',
  'start_image_url',
  'image',
  'image_url',
  'input_image',
] as const;

const LAST_FRAME_FIELDS = [
  'last_frame_image',
  'end_image',
  'last_frame',
  'last_frame_url',
  'end_image_url',
] as const;

/** Array fields that take several reference images. */
const REFERENCE_ARRAY_FIELDS = [
  'reference_images',
  'image_input',
  'input_images',
  'images',
  'image_urls',
  'reference_image_urls',
] as const;

type SchemaProperty = ReplicateModelSchema['properties'][string];

function firstPresent(
  schema: ReplicateModelSchema,
  fields: readonly string[],
): string | undefined {
  return fields.find((field) => field in schema.properties);
}

function enumValues(property: SchemaProperty | undefined): string[] {
  return Array.isArray(property?.enum)
    ? property.enum.filter(
        (value): value is string => typeof value === 'string',
      )
    : [];
}

/** The requested duration snapped to what the schema accepts. */
function resolveDuration(
  property: SchemaProperty | undefined,
  requested: number | undefined,
): number | undefined {
  if (!property) return undefined;
  const allowed = readDurations(property as unknown as Record<string, unknown>);
  const fallback =
    typeof property.default === 'number' && property.default > 0
      ? property.default
      : allowed[0];
  if (requested === undefined || allowed.length === 0) {
    return requested ?? fallback;
  }
  return allowed.reduce((closest, value) =>
    Math.abs(value - requested) < Math.abs(closest - requested)
      ? value
      : closest,
  );
}

/** A requested value kept only when the schema's enum offers it. */
function resolveChoice(
  property: SchemaProperty | undefined,
  requested: string | undefined,
): string | undefined {
  if (!property) return undefined;
  const choices = enumValues(property);
  if (requested && (choices.length === 0 || choices.includes(requested))) {
    return requested;
  }
  if (requested) {
    const match = choices.find(
      (choice) => choice.toLowerCase() === requested.toLowerCase(),
    );
    if (match) return match;
  }
  return typeof property.default === 'string' ? property.default : undefined;
}

/**
 * Request for a Replicate video model that has no dedicated builder: a model
 * approved from the provider list. Genfeed's standard inputs go to the field
 * names its reviewed schema declares, and only fields the schema declares are
 * sent. Video and audio reference inputs are never sent from here: their
 * input seconds bill apart from the output and are not priced yet.
 *
 * Without a reviewed schema it sends only the prompt, the duration and the
 * aspect ratio, which nearly every text-to-video model accepts.
 */
export function buildGenericVideoPrompt(
  params: PromptBuilderParams,
  promptText: string,
): GenericVideoInput {
  const schema = resolveModelSchema(params.modelInputSchema);
  const requestedRatio =
    params.aspectRatio ??
    (params.width && params.height
      ? calculateAspectRatio(params.width, params.height)
      : undefined);

  if (!schema) {
    return {
      prompt: promptText,
      ...(params.duration !== undefined ? { duration: params.duration } : {}),
      ...(requestedRatio ? { aspect_ratio: requestedRatio } : {}),
    };
  }

  const properties = schema.properties;
  const input: GenericVideoInput = { prompt: promptText };

  const duration = resolveDuration(properties.duration, params.duration);
  if (duration !== undefined) input.duration = duration;

  const aspectRatio = resolveChoice(properties.aspect_ratio, requestedRatio);
  if (aspectRatio) input.aspect_ratio = aspectRatio;

  const resolution = resolveChoice(properties.resolution, params.resolution);
  if (resolution) input.resolution = resolution;

  const negativePrompt = params.negativePrompt ?? params.blacklist?.join(', ');
  if (negativePrompt && 'negative_prompt' in properties) {
    input.negative_prompt = negativePrompt;
  }

  if (params.seed !== undefined && 'seed' in properties) {
    input.seed = params.seed;
  }

  if (params.isAudioEnabled !== undefined) {
    const audioField = ['generate_audio', 'audio'].find(
      (field) => properties[field]?.type === 'boolean',
    );
    if (audioField) input[audioField] = params.isAudioEnabled;
  }

  mapImageInputs(input, schema, params);
  return input;
}

/**
 * First and last frames win when an end frame is set or one image is given;
 * several images go to the schema's reference array. Models such as HappyWan
 * refuse frames combined with references, so one path is used, never both.
 */
function mapImageInputs(
  input: GenericVideoInput,
  schema: ReplicateModelSchema,
  params: PromptBuilderParams,
): void {
  const references = params.references ?? [];
  const firstFrameField = firstPresent(schema, FIRST_FRAME_FIELDS);
  const lastFrameField = firstPresent(schema, LAST_FRAME_FIELDS);
  const referenceField = firstPresent(schema, REFERENCE_ARRAY_FIELDS);
  const useReferences =
    !params.endFrame &&
    referenceField !== undefined &&
    (references.length > 1 || !firstFrameField);

  if (useReferences && references.length > 0) {
    const limit = readMaxItems(
      schema.properties[referenceField] as unknown as Record<string, unknown>,
    );
    input[referenceField] = limit ? references.slice(0, limit) : references;
    return;
  }
  if (firstFrameField && references.length > 0) {
    input[firstFrameField] = references[0];
  }
  if (lastFrameField && params.endFrame) {
    input[lastFrameField] = params.endFrame;
  }
}
