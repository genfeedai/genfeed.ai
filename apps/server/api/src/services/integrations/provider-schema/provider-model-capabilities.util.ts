import { resolveOpenapiProperty } from '@api/services/integrations/provider-schema/openapi-property.util';
import { ModelProvider } from '@genfeedai/contracts';
import { MODEL_OUTPUT_CAPABILITIES } from '@genfeedai/contracts/constants';
import {
  PROVIDER_END_FRAME_KEYS,
  PROVIDER_REFERENCE_IMAGE_KEYS,
  PROVIDER_VIDEO_INPUT_KEYS,
} from '@genfeedai/helpers';
import { isRecord } from '@genfeedai/utils/data/extract.util';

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
  const presentReferenceKeys = PROVIDER_REFERENCE_IMAGE_KEYS.filter(
    (key) => key in properties,
  );
  const referenceArray = presentReferenceKeys
    .map(property)
    .find((value) => value.type === 'array');
  const hasEndFrame = PROVIDER_END_FRAME_KEYS.some((key) => key in properties);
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

/**
 * Resolution values that name no output size: the provider picks one from the
 * prompt or an input, so no price can be quoted for them (FLUX 3.1's `auto`).
 */
const NON_CONCRETE_RESOLUTION_PATTERN = /^(auto|match[_ -].*)$/i;

/**
 * The resolutions a schema offers that name a real size, and the default a
 * request omitting one runs at: the schema default when it is concrete, else
 * the first concrete choice. A prompt bar built on these always sends a size
 * the provider can bill.
 */
export function concreteResolutionChoices(
  choices: readonly string[],
  schemaDefault?: string,
): { defaultResolution?: string; resolutions: string[] } {
  const resolutions = choices.filter(
    (choice) => !NON_CONCRETE_RESOLUTION_PATTERN.test(choice),
  );
  const defaultResolution =
    schemaDefault && resolutions.includes(schemaDefault)
      ? schemaDefault
      : resolutions[0];
  return {
    ...(defaultResolution ? { defaultResolution } : {}),
    resolutions,
  };
}

/**
 * The resolutions a reviewed provider contract prices, read from the rates'
 * `resolution` selector. Undefined when no rate prices by resolution, which
 * leaves the schema's own choices unfiltered.
 */
export function pricedResolutionValues(
  rates: readonly { when: Readonly<Record<string, unknown>> }[] | undefined,
): string[] | undefined {
  const values = new Set<string>();
  for (const rate of rates ?? []) {
    const resolution = rate.when.resolution;
    if (typeof resolution === 'string') values.add(resolution);
  }
  return values.size > 0 ? [...values] : undefined;
}

/**
 * Resolution choices and default a schema offers (`resolution` or
 * `image_size`). When the contract's priced resolutions are known, only those
 * are offered: a size the provider has no price for would be refused at quote.
 */
export function providerModelResolutions(
  schema: Record<string, unknown>,
  openapi: Record<string, unknown> = {},
  priced?: readonly string[],
): { defaultResolution?: string; resolutions: string[] } {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const field = 'resolution' in properties ? 'resolution' : 'image_size';
  const resolved = resolveOpenapiProperty(
    isRecord(properties[field]) ? properties[field] : {},
    openapi,
  );
  const choices = stringEnum(resolved);
  // A free-form field has no choices to filter and keeps its own default.
  if (choices.length === 0)
    return {
      ...(typeof resolved.default === 'string'
        ? { defaultResolution: resolved.default }
        : {}),
      resolutions: choices,
    };
  const schemaDefault =
    typeof resolved.default === 'string' ? resolved.default : undefined;
  const concrete = concreteResolutionChoices(choices, schemaDefault);
  const pricedLower = new Set(
    (priced ?? []).map((value) => value.toLowerCase()),
  );
  const offered = concrete.resolutions.filter((choice) =>
    pricedLower.has(choice.toLowerCase()),
  );
  // No overlap means the schema and the rates disagree on names; offer the
  // schema's own choices rather than none.
  return offered.length > 0
    ? concreteResolutionChoices(offered, schemaDefault)
    : concrete;
}

/** Video input fields the schema accepts; none is enabled from this alone. */
export function providerModelVideoInputs(
  schema: Record<string, unknown>,
): string[] {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  return PROVIDER_VIDEO_INPUT_KEYS.filter((key) => key in properties);
}

type DerivedCapabilityColumns = ReturnType<typeof providerModelCapabilities> &
  ReturnType<typeof providerModelResolutions>;

/** A catalog column nobody has filled: an empty list or a missing value. */
function isUnset(value: unknown): boolean {
  return value == null || (Array.isArray(value) && value.length === 0);
}

/**
 * The capability columns a registry row leaves empty that its provider input
 * schema can fill, so a model a watcher discovered shows its aspect ratios,
 * resolutions, durations and references in the prompt bar without a
 * hand-written catalog entry. A column someone already set, and any model a
 * code table curates, is left alone. A schema with no inputs, or a Crun
 * contract (which projects its own controls), derives nothing.
 */
export function deriveUnsetCapabilityColumns(
  row: { key: string; provider: string } & Partial<
    Record<keyof DerivedCapabilityColumns, unknown>
  >,
  schema: unknown,
  openapi: Record<string, unknown> = {},
  pricedResolutions?: readonly string[],
): Partial<DerivedCapabilityColumns> {
  if (
    row.provider === ModelProvider.CRUN ||
    row.key in MODEL_OUTPUT_CAPABILITIES ||
    !isRecord(schema) ||
    !isRecord(schema.properties) ||
    Object.keys(schema.properties).length === 0
  ) {
    return {};
  }
  const capabilities = providerModelCapabilities(schema, openapi);
  const derived: DerivedCapabilityColumns = {
    ...capabilities,
    ...providerModelResolutions(schema, openapi, pricedResolutions),
    // A schema with no image count makes one output per request.
    isBatchSupported: capabilities.isBatchSupported ?? false,
    maxOutputs: capabilities.maxOutputs ?? 1,
  };
  return Object.fromEntries(
    Object.entries(derived).filter(([column]) =>
      isUnset(row[column as keyof DerivedCapabilityColumns]),
    ),
  );
}
