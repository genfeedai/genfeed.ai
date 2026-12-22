/**
 * The parts of a saved brand voice that hold example text. The generator quotes
 * the brand's posts in them word for word, and a saved voice does not say which.
 */
const VOICE_SAMPLE_KEYS: ReadonlySet<string> = new Set([
  'avoidFeedback',
  'exemplarTexts',
  'goodFeedback',
  'sampleOutput',
  'voiceSampleOutput',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The approved brand identity names its sample only by its place. */
function isIdentitySample(key: string, parentKey?: string): boolean {
  return key === 'sample' && parentKey === 'voice';
}

/**
 * The example lines of a writing profile (`{ good, avoid }`) or of the approved
 * brand rules (`[{ polarity, text }]`). `examples` is a common key, so its shape
 * decides, and it is emptied to keep that shape.
 */
function withoutExampleLines(key: string, value: unknown): unknown {
  if (key !== 'examples') return value;
  if (Array.isArray(value)) {
    return value.some((item) => isPlainRecord(item) && 'polarity' in item)
      ? []
      : value;
  }
  return isPlainRecord(value) &&
    [value.good, value.avoid].some(
      (lines) => Array.isArray(lines) && lines.length > 0,
    )
    ? {}
    : value;
}

/** A brand kit draft lists its fields as `{ key, currentValue, … }` items. */
function isVoiceSampleField(value: unknown): boolean {
  return (
    isPlainRecord(value) &&
    typeof value.key === 'string' &&
    VOICE_SAMPLE_KEYS.has(value.key)
  );
}

/** The brand a response object describes, by its own id or its `brandId`. */
function readBrandId(record: Record<string, unknown>): string | undefined {
  if (record.type === 'brand' && typeof record.id === 'string') {
    return record.id;
  }
  const { attributes } = record;
  const owner = isPlainRecord(attributes) ? attributes.brandId : record.brandId;
  return typeof owner === 'string' ? owner : undefined;
}

/**
 * `value` without the voice samples of the brands `isHidden` names, asked with
 * the nearest brand around each sample. The same reference when none is left out.
 */
export function withoutVoiceSamples<T>(
  value: T,
  isHidden: (brandId: string | undefined) => boolean,
  brandId?: string,
  parentKey?: string,
): T;
export function withoutVoiceSamples(
  value: unknown,
  isHidden: (brandId: string | undefined) => boolean,
  brandId?: string,
  parentKey?: string,
): unknown {
  if (Array.isArray(value)) {
    const items = value
      .filter((item) => !(isVoiceSampleField(item) && isHidden(brandId)))
      .map((item: unknown) => withoutVoiceSamples(item, isHidden, brandId));
    return items.length === value.length &&
      items.every((item, index) => item === value[index])
      ? value
      : items;
  }
  if (!isPlainRecord(value)) return value;
  const owner = readBrandId(value) ?? brandId;
  const entries = Object.entries(value);
  const kept = entries
    .filter(
      ([key]) =>
        !(
          (VOICE_SAMPLE_KEYS.has(key) || isIdentitySample(key, parentKey)) &&
          isHidden(owner)
        ),
    )
    .map(([key, item]) => {
      const kept = withoutExampleLines(key, item);
      return [
        key,
        kept !== item && isHidden(owner)
          ? kept
          : withoutVoiceSamples(item, isHidden, owner, key),
      ] as const;
    });
  return kept.length === entries.length &&
    kept.every(([key, item]) => item === value[key])
    ? value
    : Object.fromEntries(kept);
}
