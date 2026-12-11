/**
 * Compiles a canonical image generation brief into a Google Nano Banana 2
 * family dispatch payload. Covers every sibling sharing the identical
 * dispatch shape: Nano Banana Pro, Nano Banana 2, Nano Banana 2.1, and
 * Nano Banana 2 Lite.
 *
 * The resolved aspect ratio ({@link resolveImageGenerationBriefAspectRatio})
 * is dispatched as `aspect_ratio` and feeds evidence. The capability
 * profile's `resolution` flag toggles provider support. A model that supports it dispatches the tier the brief
 * asks for, or Replicate's default tier (`NANO_BANANA_DEFAULT_RESOLUTION`)
 * when the brief names none. The tier is explicit because the reviewed
 * rate sheet prices these models per tier and a quote of this dispatch is
 * refused without one (API-GENFEED-AI-BE). Nothing in the brief is discarded.
 * Up to 14 references map onto the native `image_input` array; anything
 * beyond that is recorded as an omitted signal.
 */

import {
  buildImageGenerationBriefAppliedFields,
  buildImageGenerationBriefEvidence,
  buildImageGenerationBriefPrompt,
  buildImageGenerationBriefReferenceLabels,
  recordExcessImageGenerationBriefReferences,
  recordUnsupportedImageGenerationBriefReferenceRoles,
  resolveImageGenerationBriefAspectRatio,
  selectImageGenerationBriefReferencesByRole,
} from '@api/services/generation-brief/compile-image-generation-brief.util';
import { GenerationBriefCompileError } from '@api/services/generation-brief/generation-brief-compile.error';
import type { ImageGenerationBrief } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import { generationFidelityPolicies } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import type {
  GenerationBriefCompileEvidence,
  GenerationBriefOmittedSignal,
  NanoBanana2Dispatch,
} from '@genfeedai/contracts/api-types/contracts/generation-brief-compiler.contract';
import {
  NANO_BANANA_2_IMAGE_COMPILER_ID,
  NANO_BANANA_2_IMAGE_COMPILER_VERSION,
  nanoBanana2DispatchSchema,
} from '@genfeedai/contracts/api-types/contracts/generation-brief-compiler.contract';
import {
  NANO_BANANA_2_1_CAPABILITY_PROFILE,
  NANO_BANANA_2_CAPABILITY_PROFILE,
  NANO_BANANA_2_LITE_CAPABILITY_PROFILE,
  NANO_BANANA_3_CAPABILITY_PROFILE,
  NANO_BANANA_PRO_CAPABILITY_PROFILE,
} from '@genfeedai/contracts/api-types/contracts/generation-capability-profile.contract';
import {
  MODEL_KEYS,
  NANO_BANANA_DEFAULT_RESOLUTION,
  normalizeNanoBananaResolution,
} from '@genfeedai/contracts/constants';

const NANO_BANANA_2_MODEL_LABEL = 'Nano Banana 2';

const NANO_BANANA_2_CAPABILITY_PROFILES = [
  NANO_BANANA_PRO_CAPABILITY_PROFILE,
  NANO_BANANA_2_CAPABILITY_PROFILE,
  NANO_BANANA_2_1_CAPABILITY_PROFILE,
  NANO_BANANA_2_LITE_CAPABILITY_PROFILE,
  NANO_BANANA_3_CAPABILITY_PROFILE,
];

const NANO_BANANA_2_CAPABILITY_PROFILE_BY_MODEL_KEY = Object.fromEntries(
  NANO_BANANA_2_CAPABILITY_PROFILES.map((profile) => [
    profile.modelKey,
    profile,
  ]),
);

export interface CompileNanoBanana2GenerationBriefInput {
  brief: ImageGenerationBrief;
  modelKey: string;
}

export interface NanoBanana2CompileResult {
  brief: ImageGenerationBrief;
  dispatch: NanoBanana2Dispatch;
  evidence: GenerationBriefCompileEvidence;
}

export function compileNanoBanana2GenerationBrief(
  input: CompileNanoBanana2GenerationBriefInput,
): NanoBanana2CompileResult {
  const { brief, modelKey } = input;
  const profile = NANO_BANANA_2_CAPABILITY_PROFILE_BY_MODEL_KEY[modelKey];
  if (!profile) {
    throw new GenerationBriefCompileError(
      `Nano Banana 2 compiler received an unregistered model key: ${modelKey}.`,
      'invalid_brief',
    );
  }

  if (brief.mediaKind !== 'image') {
    throw new GenerationBriefCompileError(
      'Nano Banana 2 compiler only supports image briefs.',
      'invalid_brief',
    );
  }

  const policy = generationFidelityPolicies[brief.fidelityMode];
  const omitted: GenerationBriefOmittedSignal[] = [];

  const { excludedCount, included, unsupportedRoles } =
    selectImageGenerationBriefReferencesByRole(brief, profile.references);
  recordUnsupportedImageGenerationBriefReferenceRoles(
    omitted,
    unsupportedRoles,
    policy,
    brief.fidelityMode,
    NANO_BANANA_2_MODEL_LABEL,
  );
  recordExcessImageGenerationBriefReferences(
    omitted,
    excludedCount,
    profile.references.max,
    policy,
    brief.fidelityMode,
    NANO_BANANA_2_MODEL_LABEL,
  );

  const referenceLabels = buildImageGenerationBriefReferenceLabels(
    included,
    profile.references,
  );
  const { appliedConstraintFields, prompt } = buildImageGenerationBriefPrompt({
    brief,
    maxCharacters: profile.prompt.maxCharacters,
    modelLabel: NANO_BANANA_2_MODEL_LABEL,
    omitted,
    policy,
    referenceLabels,
    supportsNegativePrompt: false,
  });

  const aspectRatio = resolveImageGenerationBriefAspectRatio(
    modelKey,
    brief,
    profile.defaultAspectRatio,
  );

  const imageInput = included.map((reference) => reference.assetId);

  const requestedResolution = brief.output.resolution;
  const resolution = profile.resolution.supported
    ? requestedResolution
      ? normalizeNanoBananaResolution(requestedResolution)
      : NANO_BANANA_DEFAULT_RESOLUTION[modelKey]
    : undefined;

  const wantsTransparentBackground =
    brief.output.transparentBackground === true;
  const hasTransparentBackground =
    wantsTransparentBackground &&
    modelKey === MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3;
  if (wantsTransparentBackground && !hasTransparentBackground) {
    omitted.push({
      field: 'output.transparentBackground',
      reason: `${NANO_BANANA_2_MODEL_LABEL} has no transparent background output.`,
    });
  }

  // A transparent background needs an alpha channel, which only PNG has.
  const outputFormat = hasTransparentBackground
    ? 'png'
    : profile.defaults.outputFormat;

  const dispatch = nanoBanana2DispatchSchema.parse({
    aspect_ratio: aspectRatio,
    ...(imageInput.length > 0 ? { image_input: imageInput } : {}),
    output_format: outputFormat,
    prompt,
    ...(resolution ? { resolution } : {}),
    ...(profile.defaults.safetyFilterLevel
      ? { safety_filter_level: profile.defaults.safetyFilterLevel }
      : {}),
    ...(hasTransparentBackground ? { transparent_background: true } : {}),
  });

  const appliedFields = buildImageGenerationBriefAppliedFields({
    appliedConstraintFields,
    brief,
    hasReferenceLabels: referenceLabels.length > 0,
    hasSeed: false,
  });

  const evidence = buildImageGenerationBriefEvidence({
    appliedFields,
    brief,
    compilerId: NANO_BANANA_2_IMAGE_COMPILER_ID,
    compilerVersion: NANO_BANANA_2_IMAGE_COMPILER_VERSION,
    hasSeed: false,
    modelKey,
    numOutputs: 1,
    omitted,
    outputAspectRatio: aspectRatio,
    outputFormat,
    profileId: profile.id,
    profileVersion: profile.version,
    referenceAssetIds: included.map((reference) => reference.assetId),
  });

  return { brief, dispatch, evidence };
}
