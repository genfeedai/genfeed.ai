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
  model: {
    operatorOverriddenFields?: readonly string[] | null;
    isDiscovered: boolean;
    reviewStatus: string | null;
  },
  written: Record<string, unknown>,
): string[] {
  const fields = new Set(model.operatorOverriddenFields ?? []);
  // A pending discovery starts inactive. Remember an explicit disable so
  // first curation can distinguish that decision from the initial state.
  if (
    model.isDiscovered &&
    model.reviewStatus === 'pending' &&
    written.isActive === false
  )
    fields.add('isActive');
  for (const [key, value] of Object.entries(written)) {
    if (value !== undefined && OPERATOR_OVERRIDABLE_MODEL_FIELDS.has(key))
      fields.add(key);
  }
  return [...fields].sort();
}
