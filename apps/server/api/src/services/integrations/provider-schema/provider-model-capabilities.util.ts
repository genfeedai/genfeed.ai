import { resolveOpenapiProperty } from '@api/services/integrations/provider-schema/openapi-property.util';
import { isRecord } from '@genfeedai/utils/data/extract.util';

/** Single-image and array fields that carry reference or first-frame images. */
const REFERENCE_IMAGE_KEYS = [
  'image',
  'image_url',
  'images',
  'image_urls',
  'image_input',
  'input_image',
  'input_images',
  'reference_images',
  'reference_image_urls',
  'start_image',
  'start_image_url',
  'first_frame_url',
  'first_frame_image',
] as const;

const END_FRAME_KEYS = [
  'end_image_url',
  'last_frame_image',
  'last_frame',
  'end_image',
  'last_frame_url',
] as const;

/**
 * Video inputs a provider accepts. They are read so the operator sees them,
 * never switched on from the schema: input-video seconds are billed apart
 * from the output and are not priced yet.
 */
export const PROVIDER_VIDEO_INPUT_KEYS = [
  'video',
  'video_url',
  'input_video',
  'reference_videos',
  'reference_video_urls',
] as const;

/** "up to 50", "maximum 8", "max 4" in a field description. */
const MAX_ITEMS_HINT = /(?:maximum|max|up to)\s+(\d+)/i;
/** "(2-45)", "2 to 45" in a field description. */
const RANGE_HINT = /(\d+)\s*(?:-|–|to)\s*(\d+)/;
/** The longest list of whole-second durations offered as choices. */
const MAX_DURATION_CHOICES = 60;

function descriptionOf(property: Record<string, unknown>): string {
  return typeof property.description === 'string' ? property.description : '';
}

/** A schema's `maxItems`, else the limit its description states. */
export function readMaxItems(
  property: Record<string, unknown>,
): number | undefined {
  if (typeof property.maxItems === 'number') return property.maxItems;
  const hint = descriptionOf(property).match(MAX_ITEMS_HINT);
  return hint ? Number.parseInt(hint[1], 10) : undefined;
}

/**
 * Whole-second durations a schema accepts. A minimum below 1 is a sentinel
 * ("-1 lets the model choose"), so the real lower bound comes from the
 * description's range, else 1.
 */
export function readDurations(duration: Record<string, unknown>): number[] {
  if (Array.isArray(duration.enum)) {
    return duration.enum
      .map(Number)
      .filter((value) => Number.isInteger(value) && value > 0);
  }
  if (
    typeof duration.minimum !== 'number' ||
    typeof duration.maximum !== 'number' ||
    !Number.isInteger(duration.minimum) ||
    !Number.isInteger(duration.maximum)
  ) {
    return [];
  }
  let minimum = duration.minimum;
  if (minimum < 1) {
    const range = descriptionOf(duration).match(RANGE_HINT);
    const stated = range ? Number.parseInt(range[1], 10) : 1;
    minimum = Math.max(stated, 1);
  }
  const maximum = duration.maximum;
  if (maximum < minimum || maximum - minimum >= MAX_DURATION_CHOICES) {
    return [];
  }
  return Array.from(
    { length: maximum - minimum + 1 },
    (_, index) => minimum + index,
  );
}

function stringEnum(property: Record<string, unknown>): string[] {
  return Array.isArray(property.enum)
    ? property.enum.filter(
        (value): value is string => typeof value === 'string',
      )
    : [];
}

/**
 * The model-row capability columns a provider input schema implies. Fills a
 * discovered model's row; an operator can correct any of them on approval.
 */
export function providerModelCapabilities(
  schema: Record<string, unknown>,
  openapi: Record<string, unknown> = {},
) {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const property = (name: string) =>
    resolveOpenapiProperty(
      isRecord(properties[name]) ? properties[name] : {},
      openapi,
    );
  const aspect = property('aspect_ratio');
  const duration = property('duration');
  const count = property('num_images');
  const required = Array.isArray(schema.required) ? schema.required : [];
  const presentReferenceKeys = REFERENCE_IMAGE_KEYS.filter(
    (key) => key in properties,
  );
  const referenceArray = presentReferenceKeys
    .map(property)
    .find((value) => value.type === 'array');
  const hasEndFrame = END_FRAME_KEYS.some((key) => key in properties);
  const durations = readDurations(duration);
  const defaultDuration = Number(duration.default);
  const referenceLimit = referenceArray
    ? readMaxItems(referenceArray)
    : undefined;
  return {
    aspectRatios: stringEnum(aspect),
    ...(typeof aspect.default === 'string'
      ? { defaultAspectRatio: aspect.default }
      : {}),
    ...(Number.isInteger(defaultDuration) && defaultDuration > 0
      ? { defaultDuration }
      : {}),
    durations,
    hasAudioToggle: ['generate_audio', 'audio'].some(
      (key) => property(key).type === 'boolean',
    ),
    hasDurationEditing: 'duration' in properties,
    hasEndFrame,
    hasInterpolation: hasEndFrame,
    hasResolutionOptions:
      'resolution' in properties || 'image_size' in properties,
    isReferencesMandatory: presentReferenceKeys.some((key) =>
      required.includes(key),
    ),
    ...(typeof referenceLimit === 'number'
      ? { maxReferences: referenceLimit }
      : !referenceArray && presentReferenceKeys.length > 0
        ? { maxReferences: hasEndFrame ? 2 : 1 }
        : {}),
    ...(typeof count.maximum === 'number'
      ? { maxOutputs: count.maximum, isBatchSupported: count.maximum > 1 }
      : {}),
  };
}

/** Resolution choices and default a schema offers (`resolution` or `image_size`). */
export function providerModelResolutions(
  schema: Record<string, unknown>,
  openapi: Record<string, unknown> = {},
): { defaultResolution?: string; resolutions: string[] } {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const field = 'resolution' in properties ? 'resolution' : 'image_size';
  const resolved = resolveOpenapiProperty(
    isRecord(properties[field]) ? properties[field] : {},
    openapi,
  );
  return {
    ...(typeof resolved.default === 'string'
      ? { defaultResolution: resolved.default }
      : {}),
    resolutions: stringEnum(resolved),
  };
}

/** Video input fields the schema accepts; none is enabled from this alone. */
export function providerModelVideoInputs(
  schema: Record<string, unknown>,
): string[] {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  return PROVIDER_VIDEO_INPUT_KEYS.filter((key) => key in properties);
}
