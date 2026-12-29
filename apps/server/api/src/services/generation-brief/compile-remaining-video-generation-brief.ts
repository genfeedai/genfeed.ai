import {
  joinGenerationBriefPromptParts,
  recordOmittedGenerationBriefSignal,
} from '@api/services/generation-brief/compile-image-generation-brief.util';
import { buildVideoGenerationBriefIntentParts } from '@api/services/generation-brief/compile-video-generation-brief.util';
import { GenerationBriefCompileError } from '@api/services/generation-brief/generation-brief-compile.error';
import {
  describeReferenceVideoViolation,
  getProviderVideoInputLimits,
} from '@api/services/generation-brief/provider-video-input-limits';
import type { RemainingVideoGenerationBriefFamily } from '@api/services/generation-brief/remaining-video-generation-brief-families';
import { buildEndFrameUnsupportedMessage } from '@api/services/generation-brief/video-end-frame-support';
import { normalizeProviderVideoDuration } from '@api/services/prompt-builder/builders/replicate/provider-video-duration.util';
import type { VideoGenerationBrief } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import { generationFidelityPolicies } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import type {
  RemainingVideoDispatch,
  VideoGenerationBriefOmittedSignal,
} from '@genfeedai/contracts/api-types/contracts/video-generation-brief-compiler.contract';
import {
  remainingVideoCompileEvidenceSchema,
  remainingVideoDispatchSchema,
  VIDEO_GENERATION_BRIEF_CONTRACT_VERSION,
} from '@genfeedai/contracts/api-types/contracts/video-generation-brief-compiler.contract';
import type { RemainingVideoCapabilityProfile } from '@genfeedai/contracts/api-types/contracts/video-generation-capability-profile-remaining.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { normalizeAspectRatioForModel } from '@genfeedai/helpers';
import {
  getFixedVideoResolution,
  getVideoResolutionsByModel,
} from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';

const KLING_V4_MODEL_KEYS: ReadonlySet<string> = new Set([
  MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
  MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
]);
const SEEDANCE_REPLICATE_MODEL_KEYS: ReadonlySet<string> = new Set([
  MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0,
  MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_0_FAST,
  MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
]);
const MUTUALLY_EXCLUSIVE_FRAMES_AND_REFERENCES_MODEL_KEYS: ReadonlySet<string> =
  new Set([
    ...SEEDANCE_REPLICATE_MODEL_KEYS,
    MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
    MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
  ]);

export interface CompileRemainingVideoGenerationBriefInput {
  brief: VideoGenerationBrief;
  family: RemainingVideoGenerationBriefFamily;
  modelKey: string;
  seed?: number;
}

function profileForModelKey(
  family: RemainingVideoGenerationBriefFamily,
  modelKey: string,
): RemainingVideoCapabilityProfile | undefined {
  return family.profiles.find(
    (profile: RemainingVideoCapabilityProfile) => profile.modelKey === modelKey,
  );
}

function resolveDuration(
  brief: VideoGenerationBrief,
  profile: RemainingVideoCapabilityProfile,
  resolution: string | undefined,
): number {
  const { defaultSeconds, maxSeconds, minSeconds } = profile.duration;
  const requested = brief.output.durationSeconds ?? defaultSeconds;
  // A provider that publishes its clip range gets the request rejected when it
  // falls outside; every other model keeps the clamp.
  if (
    getProviderVideoInputLimits(profile.modelKey) &&
    (requested < minSeconds || requested > maxSeconds)
  ) {
    throw new GenerationBriefCompileError(
      `${profile.modelKey} makes clips of ${minSeconds} to ${maxSeconds} seconds; ${requested} s was requested. Pick a length in that range.`,
      'invalid_brief',
    );
  }
  const clamped = Math.round(
    Math.min(Math.max(requested, minSeconds), maxSeconds),
  );
  // Models with fixed clip lengths dispatch the length the provider runs, so
  // the quoted duration is the executed one (Hailuo 5 s runs as 6 s).
  return (
    normalizeProviderVideoDuration(profile.modelKey, clamped, resolution) ??
    clamped
  );
}

function requiresFirstFrame(
  family: RemainingVideoGenerationBriefFamily,
  profile: RemainingVideoCapabilityProfile,
): boolean {
  return (
    family.requireFirstFrame === true ||
    (profile.generationModes.length === 1 &&
      profile.generationModes[0] === 'image_to_video')
  );
}

export function compileRemainingVideoGenerationBrief(
  input: CompileRemainingVideoGenerationBriefInput,
): {
  brief: VideoGenerationBrief;
  dispatch: RemainingVideoDispatch;
  evidence: ReturnType<typeof remainingVideoCompileEvidenceSchema.parse>;
} {
  const { brief, family, modelKey, seed } = input;
  const profile = profileForModelKey(family, modelKey);
  if (!profile) {
    throw new GenerationBriefCompileError(
      `${family.spec.modelLabel} compiler received an unregistered model key: ${modelKey}.`,
      'invalid_brief',
    );
  }

  if (brief.mediaKind !== 'video') {
    throw new GenerationBriefCompileError(
      `${family.spec.modelLabel} compiler only supports video briefs.`,
      'invalid_brief',
    );
  }

  const source = brief.sourceVideo;
  if (source && !profile.references.nativeFields.includes('base_video')) {
    throw new GenerationBriefCompileError(
      'This model does not support source-video editing.',
      'invalid_brief',
    );
  }
  if (
    source &&
    brief.references.some(
      (reference) =>
        reference.role === 'first_frame' || reference.role === 'last_frame',
    )
  ) {
    throw new GenerationBriefCompileError(
      'Source-video edits cannot use start or end frames. Use separate character or outfit references.',
      'invalid_brief',
    );
  }
  if (source) {
    const limits = getProviderVideoInputLimits(modelKey);
    const violation = limits
      ? describeReferenceVideoViolation(limits, {
          seconds: source.durationSeconds,
          width: source.width,
          height: source.height,
        })
      : 'Source-video editing is unsupported.';
    if (violation)
      throw new GenerationBriefCompileError(violation, 'invalid_brief');
  }
  const spec = family.spec;
  const policy = generationFidelityPolicies[brief.fidelityMode];
  const omitted: VideoGenerationBriefOmittedSignal[] = [];
  const required = brief.fidelityMode === 'strict';

  let firstFrameAssetId: string | undefined;
  let firstFrameFromSubject = false;
  let lastFrameAssetId: string | undefined;
  const extraReferenceAssetIds: string[] = [];
  // Roles that landed on the multi-image identity field, so evidence can
  // show `references.character` / `references.product` were applied rather
  // than only the start and last frames (#4652).
  const extraReferenceRoles = new Set<string>();
  const videoReferenceAssetIds: string[] = [];
  const supportsFirstFrame = profile.references.roles.includes('first_frame');

  for (const reference of brief.references) {
    if (reference.role === 'reference_video') {
      if (
        spec.videoReferenceField &&
        profile.references.nativeFields.includes(spec.videoReferenceField)
      ) {
        videoReferenceAssetIds.push(reference.assetId);
        continue;
      }
      recordOmittedGenerationBriefSignal(
        omitted,
        'references.reference_video',
        `${spec.modelLabel} cannot honor video references.`,
        policy,
        required,
        spec.modelLabel,
      );
      continue;
    }
    // An end frame is honoured through the model's own end-frame field or the
    // request is rejected: it never degrades to a plain reference image and is
    // never dropped without a word.
    if (reference.role === 'last_frame') {
      if (
        lastFrameAssetId === undefined &&
        spec.lastFrameField &&
        profile.references.nativeFields.includes(spec.lastFrameField)
      ) {
        lastFrameAssetId = reference.assetId;
        continue;
      }
      throw new GenerationBriefCompileError(
        lastFrameAssetId === undefined
          ? buildEndFrameUnsupportedMessage(spec.modelLabel, modelKey)
          : `${spec.modelLabel} accepts one end frame.`,
        'invalid_brief',
      );
    }
    // `identity` references (agent path) are never a start frame by choice. A
    // model that only has a first-frame input still gets its one image there.
    if (
      reference.role === 'character' &&
      supportsFirstFrame &&
      !profile.references.roles.includes('character') &&
      firstFrameAssetId === undefined
    ) {
      firstFrameAssetId = reference.assetId;
      continue;
    }
    // A model with reference images but no start-frame input takes the first
    // picture as a reference; dropping it would lose the main one.
    if (
      reference.role === 'first_frame' &&
      (family.isReferenceOnly ||
        (!supportsFirstFrame &&
          spec.extraReferenceField &&
          profile.references.nativeFields.includes(spec.extraReferenceField)))
    ) {
      extraReferenceAssetIds.push(reference.assetId);
      extraReferenceRoles.add('subject');
      continue;
    }
    if (!profile.references.roles.includes(reference.role)) {
      recordOmittedGenerationBriefSignal(
        omitted,
        `references.${reference.role}`,
        `${spec.modelLabel} does not support ${reference.role} references for ${profile.modelKey}.`,
        policy,
        required,
        spec.modelLabel,
      );
      continue;
    }
    if (
      (reference.role === 'first_frame' ||
        (reference.role === 'subject' && supportsFirstFrame)) &&
      firstFrameAssetId === undefined
    ) {
      firstFrameAssetId = reference.assetId;
      firstFrameFromSubject = reference.role === 'subject';
      continue;
    }
    if (
      spec.extraReferenceField &&
      profile.references.nativeFields.includes(spec.extraReferenceField)
    ) {
      extraReferenceAssetIds.push(reference.assetId);
      extraReferenceRoles.add(reference.role);
      continue;
    }
    recordOmittedGenerationBriefSignal(
      omitted,
      `references.${reference.role}`,
      `${spec.modelLabel} cannot honor additional ${reference.role} references.`,
      policy,
      required,
      spec.modelLabel,
    );
  }

  if (lastFrameAssetId && !firstFrameAssetId) {
    throw new GenerationBriefCompileError(
      `${spec.modelLabel} requires a first-frame reference before a last-frame reference.`,
      'invalid_brief',
    );
  }

  // Replicate's Seedance and HappyWan models, and Seedance 2.6 on fal, run
  // either frames (`image`/`first_frame_image`, `last_frame_image`) or
  // references (`reference_images`, `reference_videos`), never both. A lone
  // start image rides the first-frame field; once references are present it
  // becomes one of them. Only a last frame has no reference form.
  if (MUTUALLY_EXCLUSIVE_FRAMES_AND_REFERENCES_MODEL_KEYS.has(modelKey)) {
    const hasReferences =
      videoReferenceAssetIds.length > 0 || extraReferenceAssetIds.length > 0;
    if (hasReferences && lastFrameAssetId) {
      throw new GenerationBriefCompileError(
        `${spec.modelLabel} cannot combine first or last frames with reference images or videos.`,
        'invalid_brief',
      );
    }
    if (hasReferences && firstFrameAssetId) {
      extraReferenceAssetIds.unshift(firstFrameAssetId);
      extraReferenceRoles.add('subject');
      firstFrameAssetId = undefined;
    }
  }

  // Kling 4.0 and Muse Video 2 take a start frame and reference videos
  // together. A subject image is a character reference then, not the opening
  // frame; only an explicit first-frame reference stays a start frame.
  if (
    (KLING_V4_MODEL_KEYS.has(modelKey) ||
      modelKey === MODEL_KEYS.FAL_META_MUSE_VIDEO_2) &&
    (source !== undefined || videoReferenceAssetIds.length > 0) &&
    firstFrameAssetId &&
    firstFrameFromSubject
  ) {
    extraReferenceAssetIds.unshift(firstFrameAssetId);
    extraReferenceRoles.add('subject');
    firstFrameAssetId = undefined;
  }

  const countsFirstFrame =
    modelKey === MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH ||
    modelKey === MODEL_KEYS.HEYGEN_VIDEO ||
    modelKey === MODEL_KEYS.FAL_HEYGEN_VIDEO ||
    modelKey === MODEL_KEYS.FAL_META_MUSE_VIDEO_2 ||
    modelKey === MODEL_KEYS.HIGGSFIELD_GENJUTSU;
  // Kling 4.0 caps start, end and reference images together.
  const countsAllFrames = KLING_V4_MODEL_KEYS.has(modelKey);
  const imageReferenceCount = countsAllFrames
    ? Number(firstFrameAssetId !== undefined) +
      Number(lastFrameAssetId !== undefined) +
      extraReferenceAssetIds.length
    : countsFirstFrame
      ? Number(firstFrameAssetId !== undefined) + extraReferenceAssetIds.length
      : extraReferenceAssetIds.length;
  const maxImageReferences =
    modelKey === MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO &&
    videoReferenceAssetIds.length > 0
      ? 4
      : profile.references.max;
  if (imageReferenceCount > maxImageReferences) {
    throw new GenerationBriefCompileError(
      `${spec.modelLabel} accepts at most ${maxImageReferences} image references${countsAllFrames ? ' including the start and end frames' : ''}.`,
      'invalid_brief',
    );
  }

  const maxVideoReferences =
    profile.maxVideoReferences ?? profile.references.max;
  if (
    videoReferenceAssetIds.length + Number(source !== undefined) >
    maxVideoReferences
  ) {
    throw new GenerationBriefCompileError(
      `${spec.modelLabel} accepts at most ${maxVideoReferences} video references.`,
      'invalid_brief',
    );
  }

  if (
    family.isReferenceOnly &&
    imageReferenceCount + videoReferenceAssetIds.length === 0
  ) {
    throw new GenerationBriefCompileError(
      `${spec.modelLabel} requires at least one reference image or video.`,
      'unsupported_required_signal',
    );
  }

  if (requiresFirstFrame(family, profile) && !firstFrameAssetId) {
    throw new GenerationBriefCompileError(
      `${spec.modelLabel} requires a first-frame reference image.`,
      'unsupported_required_signal',
    );
  }

  if (
    modelKey === MODEL_KEYS.HIGGSFIELD_GENJUTSU &&
    videoReferenceAssetIds.length === 0
  ) {
    throw new GenerationBriefCompileError(
      'Higgsfield Genjutsu requires a source video and at least one character image.',
      'unsupported_required_signal',
    );
  }

  const parts = buildVideoGenerationBriefIntentParts(brief);

  const negativeParts: string[] = [];
  if (policy.applyConstraints) {
    for (const constraint of brief.constraints) {
      if (
        constraint.kind === 'desired_outcome' ||
        constraint.kind === 'exact_composition'
      ) {
        parts.push(constraint.value);
        continue;
      }
      if (spec.negativePromptField) {
        negativeParts.push(constraint.value);
        continue;
      }
      recordOmittedGenerationBriefSignal(
        omitted,
        `constraints.${constraint.kind}`,
        `${spec.modelLabel} has no native negative-prompt field.`,
        policy,
        constraint.required,
        spec.modelLabel,
      );
    }
  }

  const prompt = joinGenerationBriefPromptParts(parts);
  if (!prompt) {
    throw new GenerationBriefCompileError(
      `${spec.modelLabel} compilation produced an empty prompt.`,
      'invalid_brief',
    );
  }

  if (brief.output.aspectRatio && !profile.aspectRatio.supported) {
    throw new GenerationBriefCompileError(
      `${spec.modelLabel} does not support aspect ratio.`,
      'invalid_brief',
    );
  }
  if (
    brief.output.durationSeconds !== undefined &&
    !profile.duration.supported
  ) {
    throw new GenerationBriefCompileError(
      `${spec.modelLabel} does not support duration.`,
      'invalid_brief',
    );
  }
  const aspectRatio = source
    ? `${source.width}:${source.height}`
    : profile.aspectRatio.supported
      ? normalizeAspectRatioForModel(
          modelKey,
          brief.output.aspectRatio ?? profile.defaultAspectRatio,
        )
      : undefined;
  const resolutionOptions = getVideoResolutionsByModel(modelKey);
  const fixedResolution = getFixedVideoResolution(modelKey);
  // Asking a one-size model for its own size is no choice to dispatch.
  const isFixedResolutionRequested =
    fixedResolution !== undefined &&
    brief.output.resolution?.toLowerCase() === fixedResolution.toLowerCase();
  // The catalog spells a value one way ('768P', '4k'); accept any case and
  // dispatch the catalog's spelling. An unknown value stays as sent so the
  // check below rejects it.
  const requestedResolution =
    brief.output.resolution && !isFixedResolutionRequested
      ? (resolutionOptions.find(
          (option) =>
            option.value.toLowerCase() ===
            brief.output.resolution?.toLowerCase(),
        )?.value ?? brief.output.resolution)
      : undefined;
  const resolution = requestedResolution ?? profile.defaults.resolution;
  const duration = source
    ? source.durationSeconds
    : profile.duration.supported
      ? resolveDuration(brief, profile, resolution)
      : undefined;
  const hasSeed = seed !== undefined && profile.seed.supported;
  if (
    requestedResolution &&
    !resolutionOptions.some((option) => option.value === requestedResolution)
  ) {
    throw new GenerationBriefCompileError(
      `${spec.modelLabel} does not support resolution "${requestedResolution}" for model "${modelKey}".${fixedResolution ? ` It only makes ${fixedResolution}.` : ''}`,
      'invalid_brief',
    );
  }
  if (
    modelKey === MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO &&
    resolution === '4k' &&
    videoReferenceAssetIds.length > 0
  ) {
    throw new GenerationBriefCompileError(
      'Kling v3 Omni does not support video references in 4K mode.',
      'invalid_brief',
    );
  }
  const presetId = spec.presetField ? brief.output.presetId : undefined;
  if (spec.presetField && !presetId) {
    throw new GenerationBriefCompileError(
      `${spec.modelLabel} requires a style preset (output.presetId).`,
      'invalid_brief',
    );
  }

  const dispatchPayload: Record<string, boolean | number | string | string[]> =
    {
      prompt,
      ...(spec.extraDefaults ?? {}),
    };
  if (spec.presetField && presetId) {
    dispatchPayload[spec.presetField] = presetId;
  }

  if (spec.aspectRatioField && aspectRatio && !source) {
    dispatchPayload[spec.aspectRatioField] =
      modelKey === MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5 &&
      firstFrameAssetId &&
      lastFrameAssetId
        ? 'adaptive'
        : aspectRatio;
  }
  if (spec.durationField && duration !== undefined && !source) {
    dispatchPayload[spec.durationField] = duration;
  }
  if (spec.negativePromptField && negativeParts.length > 0) {
    dispatchPayload[spec.negativePromptField] =
      joinGenerationBriefPromptParts(negativeParts);
  }
  if (hasSeed && seed !== undefined) {
    dispatchPayload.seed = seed;
  }
  if (spec.resolutionField && resolution) {
    dispatchPayload[spec.resolutionField] = resolution;
  }
  if (spec.firstFrameField && firstFrameAssetId) {
    dispatchPayload[spec.firstFrameField] = firstFrameAssetId;
  }
  if (spec.lastFrameField && lastFrameAssetId) {
    dispatchPayload[spec.lastFrameField] = lastFrameAssetId;
  }
  if (spec.extraReferenceField && extraReferenceAssetIds.length > 0) {
    dispatchPayload[spec.extraReferenceField] = extraReferenceAssetIds;
  }
  if (spec.videoReferenceField && videoReferenceAssetIds.length > 0) {
    dispatchPayload[spec.videoReferenceField] =
      spec.videoReferenceField === 'reference_video' ||
      spec.videoReferenceField === 'video'
        ? videoReferenceAssetIds[0]
        : videoReferenceAssetIds;
  }

  if (source) dispatchPayload.base_video = source.assetId;
  const dispatch = remainingVideoDispatchSchema.parse(dispatchPayload);
  const evidence = remainingVideoCompileEvidenceSchema.parse({
    appliedFields: [
      'intent.objective',
      ...(source ? ['sourceVideo'] : []),
      ...(aspectRatio ? ['output.aspectRatio'] : []),
      ...(duration !== undefined ? ['output.durationSeconds'] : []),
      ...(brief.intent.subjects.length > 0 ? ['intent.subjects'] : []),
      ...(brief.intent.scene ? ['intent.scene'] : []),
      ...(brief.intent.composition ? ['intent.composition'] : []),
      ...(brief.intent.lighting ? ['intent.lighting'] : []),
      ...(brief.intent.cinematography ? ['intent.cinematography'] : []),
      ...(brief.intent.motion ? ['intent.motion'] : []),
      ...(brief.intent.visualDirection ? ['intent.visualDirection'] : []),
      ...(brief.intent.audioDirection ? ['intent.audioDirection'] : []),
      ...(firstFrameAssetId ? ['references.first_frame'] : []),
      ...(lastFrameAssetId ? ['references.last_frame'] : []),
      ...[...extraReferenceRoles]
        .filter((role) => role !== 'first_frame' && role !== 'last_frame')
        .map((role) => `references.${role}`),
      ...(resolution ? ['output.resolution'] : []),
      ...(presetId ? ['output.presetId'] : []),
      ...(videoReferenceAssetIds.length > 0
        ? ['references.reference_video']
        : []),
    ],
    briefVersion: VIDEO_GENERATION_BRIEF_CONTRACT_VERSION,
    compilerId: family.compilerId,
    compilerVersion: family.compilerVersion,
    fidelityMode: brief.fidelityMode,
    mediaKind: 'video',
    modelKey,
    omittedSignals: omitted,
    output: {
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(duration !== undefined ? { durationSeconds: duration } : {}),
      hasSeed,
      ...(resolution ? { resolution } : {}),
    },
    profileId: profile.id,
    profileVersion: profile.version,
    referenceAssetIds: [
      ...(source ? [source.assetId] : []),
      ...brief.references.map((reference) => reference.assetId),
    ],
    status: 'compiled',
  });

  return { brief, dispatch, evidence };
}
