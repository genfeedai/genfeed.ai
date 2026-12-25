/**
 * Seed-owned model fields an operator may change on a platform model. When an
 * operator writes one, it is recorded in `operatorOverriddenFields` and the
 * deploy-time catalog sync stops writing it, so the edit survives the deploy.
 */
const OPERATOR_OVERRIDABLE_MODEL_FIELDS: ReadonlySet<string> = new Set([
  'aspectRatios',
  'capabilities',
  'category',
  'costTier',
  'defaultAspectRatio',
  'defaultDuration',
  'defaultResolution',
  'description',
  'durations',
  'hasAudioToggle',
  'hasDurationEditing',
  'hasEndFrame',
  'hasInterpolation',
  'hasResolutionOptions',
  'hasSpeech',
  'hasVideoReferences',
  'isBatchSupported',
  'isReferencesMandatory',
  'label',
  'maxOutputs',
  'maxReferences',
  'maxVideoReferences',
  'qualityTier',
  'recommendedFor',
  'resolutions',
  'speedTier',
  'supportsFeatures',
  'usesOrientation',
]);

/** The row's overridden fields plus the overridable ones this write sets. */
export function mergeOperatorOverriddenFields(
  existing: readonly string[] | null | undefined,
  written: Record<string, unknown>,
): string[] {
  const fields = new Set(existing ?? []);
  for (const [key, value] of Object.entries(written)) {
    if (value !== undefined && OPERATOR_OVERRIDABLE_MODEL_FIELDS.has(key))
      fields.add(key);
  }
  return [...fields].sort();
}
