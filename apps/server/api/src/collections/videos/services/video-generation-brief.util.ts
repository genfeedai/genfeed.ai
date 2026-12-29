import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import { resolveAdPresetBriefReferences } from '@api/collections/videos/services/ad-preset-submit.util';
import { attachAvatarAudioToCompiledDispatch } from '@api/collections/videos/services/avatar-compiled-dispatch.util';
import { assertMinimaxH3ReferenceDurations } from '@api/collections/videos/services/minimax-h3-reference.util';
import {
  assertSeedanceReferenceVideoDuration,
  SEEDANCE_2_0_REFERENCE_SECONDS,
} from '@api/collections/videos/services/seedance-reference-evidence.util';
import type { ResolvedVideoGenerationRequest } from '@api/collections/videos/services/video-generation.types';
import { buildVideoDirection } from '@api/collections/videos/services/video-generation-direction.util';
import {
  assertStoredFrameImageSize,
  resolveCompiledAudioReferences,
  resolveStoredVideoReference,
  type StoredVideoReferenceOptions,
} from '@api/collections/videos/services/video-generation-reference.util';
import type { VideoReferenceUrlService } from '@api/collections/videos/services/video-reference-url.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  GenerationBriefCompileError,
  runVideoGenerationBrief,
} from '@api/services/generation-brief';
import { omitMentionedText } from '@api/services/generation-brief/omit-mentioned-text.util';
import { getProviderVideoInputLimits } from '@api/services/generation-brief/provider-video-input-limits';
import { rawPromptBriefEvidence } from '@api/services/generation-brief/redact-generation-brief-evidence';
import type {
  GenerationBriefReference,
  VideoGenerationBrief,
} from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import type { VideoGenerationBriefPersistedEvidence } from '@genfeedai/contracts/api-types/contracts/video-generation-brief-compiler.contract';
import { buildVideoGenerationBriefExemptionSource } from '@genfeedai/contracts/api-types/contracts/video-generation-brief-compiler.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import type { ConfigService } from '@libs/config/config.service';
import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Kling 4.0 reads each reference video's container from the URL path, and its
 * limits (length, size, combined length) come from the provider's own schema.
 */
function videoReferenceOptions(
  model: string | undefined,
): StoredVideoReferenceOptions | undefined {
  if (model === MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI)
    return {
      maxSeconds: SEEDANCE_2_0_REFERENCE_SECONDS.max,
      minSeconds: SEEDANCE_2_0_REFERENCE_SECONDS.min,
    };
  const limits = model ? getProviderVideoInputLimits(model) : undefined;
  return limits ? { limits, namedSource: true } : undefined;
}

export interface CompiledDispatchReferenceDeps {
  configService: ConfigService;
  filesClientService: FilesClientService;
  ingredientsService: IngredientsService;
  referenceUrls: VideoReferenceUrlService;
}

function compileVideoGenerationBrief(params: {
  sourceVideo?: VideoGenerationBrief['sourceVideo'];
  createVideoDto: CreateVideoDto;
  height: number;
  model: string;
  generationHarness: GenerationHarnessReceipt;
  referenceIds: string[];
  runReferences?: readonly GenerationBriefReference[];
  width: number;
}): {
  brief?: VideoGenerationBrief;
  dispatch?: Record<string, unknown>;
  evidence: VideoGenerationBriefPersistedEvidence;
  generationSource: string;
} {
  const objective = params.generationHarness.enhancedPrompt;
  const { createVideoDto } = params;
  const isStructuredApplied =
    params.generationHarness.status === 'applied' &&
    Boolean(params.generationHarness.structuredPrompt);
  // The enhanced prompt often already says the subject and action in its own words.
  const [subject] = omitMentionedText(objective, [createVideoDto.subject]);
  const [action] = omitMentionedText(objective, [createVideoDto.action]);
  const direction = isStructuredApplied
    ? {}
    : buildVideoDirection({
        ...createVideoDto,
        action,
        subject,
      }).brief;
  const avoid = [
    ...(params.createVideoDto.blacklist ?? []),
    ...(params.createVideoDto.negativePrompt
      ? [params.createVideoDto.negativePrompt]
      : []),
  ];

  try {
    const compiled = runVideoGenerationBrief({
      sourceVideo: params.sourceVideo,
      audioDirection: params.createVideoDto.speech,
      audioReferenceIds: params.createVideoDto.audioReferences,
      avoid,
      brandingMode: params.createVideoDto.brandingMode,
      composition: direction.composition,
      durationSeconds: params.createVideoDto.duration,
      fidelityMode: params.createVideoDto.fidelityMode,
      endFrameId: params.createVideoDto.endFrame,
      height: params.height,
      isBrandingEnabled: params.createVideoDto.isBrandingEnabled,
      lighting: direction.lighting,
      model: params.model,
      motion: direction.motion,
      objective,
      referenceIds: params.referenceIds,
      references: resolveAdPresetBriefReferences(params),
      resolution: params.createVideoDto.resolution,
      scene: direction.scene,
      seed: params.createVideoDto.seed,
      subjects: direction.subjects,
      surface: 'studio',
      visualDirection: direction.visualDirection,
      videoReferenceIds: params.createVideoDto.videoReferences,
      width: params.width,
    });
    if (params.generationHarness.status === 'skipped') {
      compiled.evidence = {
        ...rawPromptBriefEvidence(compiled.evidence),
        actionVerb: compiled.evidence.actionVerb,
        dispatchMode: compiled.evidence.dispatchMode,
      };
      compiled.generationSource = buildVideoGenerationBriefExemptionSource(
        'raw_prompt_requested',
      );
    }
    attachAvatarAudioToCompiledDispatch(
      params.model,
      compiled.dispatch,
      params.createVideoDto.audioUrl,
    );
    return compiled;
  } catch (error: unknown) {
    if (error instanceof GenerationBriefCompileError) {
      throw new HttpException(
        {
          detail: error.message,
          title: 'Generation brief compilation failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }
    throw error;
  }
}

/** Frame fields whose size a provider with published limits checks. */
const FRAME_IMAGE_ROLES: Readonly<Record<string, string>> = {
  end_image: 'end frame',
  start_image: 'start frame',
};

async function resolveCompiledDispatchReferenceUrls(
  deps: CompiledDispatchReferenceDeps,
  dispatch: Record<string, unknown>,
  organizationId: string,
  grantedOwners?: ReadonlyMap<string, string>,
  model?: string,
  audioReferenceUrls: ReadonlyMap<string, string> = new Map(),
): Promise<{
  dispatch: Record<string, unknown>;
  referenceVideoSeconds: number;
}> {
  let referenceVideoSeconds = 0;
  const resolveUrl = async (
    referenceId: string,
    role: string,
  ): Promise<string> => {
    const url = await deps.referenceUrls.resolveUrl({
      grantedOwners,
      organizationId,
      referenceId,
    });
    if (!url) {
      throw new HttpException(
        {
          detail: `Could not resolve a source URL for the ${role} reference`,
          title: 'Generation brief reference resolution failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }
    return url;
  };

  const stringFields = [
    'first_frame_image',
    'last_frame_image',
    'image',
    'image_url',
    'start_image',
    'input_reference',
    'last_frame',
    'end_image',
    'end_image_url',
    'last_image',
  ] as const;
  const videoStringFields = ['base_video', 'reference_video'] as const;
  const arrayFields = [
    'image_urls',
    'reference_image_urls',
    'reference_images',
  ] as const;
  const videoArrayFields = [
    'reference_video_urls',
    'reference_videos',
    'video_urls',
  ] as const;

  const resolved: Record<string, unknown> = { ...dispatch };

  const frameLimits = model ? getProviderVideoInputLimits(model) : undefined;
  for (const field of stringFields) {
    const value = dispatch[field];
    if (typeof value === 'string' && value.length > 0) {
      const frameRole = FRAME_IMAGE_ROLES[field];
      if (frameLimits && frameRole) {
        await assertStoredFrameImageSize(
          deps.ingredientsService,
          value,
          organizationId,
          frameLimits,
          frameRole,
        );
      }
      resolved[field] = await resolveUrl(value, field);
    }
  }

  for (const field of arrayFields) {
    const value = dispatch[field];
    if (Array.isArray(value)) {
      resolved[field] = await Promise.all(
        value
          .filter((entry): entry is string => typeof entry === 'string')
          .map((entry) => resolveUrl(entry, field)),
      );
    }
  }

  for (const field of videoStringFields) {
    const value = dispatch[field];
    if (typeof value === 'string' && value.length > 0) {
      const reference = await resolveStoredVideoReference(
        deps.ingredientsService,
        deps.filesClientService,
        deps.configService,
        value,
        organizationId,
        field,
        videoReferenceOptions(model),
      );
      referenceVideoSeconds += reference.duration;
      resolved[field] = reference.url;
    }
  }

  for (const field of videoArrayFields) {
    const value = dispatch[field];
    if (Array.isArray(value)) {
      const references = await Promise.all(
        value
          .filter((entry): entry is string => typeof entry === 'string')
          .map((entry) =>
            resolveStoredVideoReference(
              deps.ingredientsService,
              deps.filesClientService,
              deps.configService,
              entry,
              organizationId,
              field,
              videoReferenceOptions(model),
            ),
          ),
      );
      if (model === MODEL_KEYS.REPLICATE_MINIMAX_H3) {
        assertMinimaxH3ReferenceDurations(
          references.map((reference) => reference.duration),
          'video',
        );
      }
      const totalSecondsLimit =
        model === undefined
          ? undefined
          : getProviderVideoInputLimits(model)?.referenceVideosTotalSeconds;
      const totalSeconds = references.reduce(
        (total, reference) => total + reference.duration,
        0,
      );
      if (
        totalSecondsLimit !== undefined &&
        totalSeconds + referenceVideoSeconds > totalSecondsLimit
      ) {
        throw new HttpException(
          {
            detail: `Reference videos may add up to ${totalSecondsLimit} seconds; these add up to ${(totalSeconds + referenceVideoSeconds).toFixed(1)} s. Drop a clip or trim them.`,
            title: 'Invalid video reference',
          },
          HttpStatus.BAD_REQUEST,
        );
      }
      // Kling 4.0 publishes its own limits, checked above.
      if (
        field === 'reference_videos' &&
        (model === undefined || !getProviderVideoInputLimits(model))
      ) {
        assertSeedanceReferenceVideoDuration(
          references.map((reference) => reference.duration),
        );
      }
      referenceVideoSeconds += references.reduce(
        (total, reference) => total + reference.duration,
        0,
      );
      resolved[field] = references.map((reference) => reference.url);
    }
  }

  const audioIds = dispatch.reference_audio_urls;
  if (Array.isArray(audioIds)) {
    resolved.reference_audio_urls = resolveCompiledAudioReferences(
      audioIds,
      audioReferenceUrls,
    );
  }
  return { dispatch: resolved, referenceVideoSeconds };
}

/**
 * The brief step of preparation: brand context, compiled brief and dispatch,
 * then the dispatch's reference ids resolved to URLs.
 */
export async function prepareGenerationBrief(
  deps: CompiledDispatchReferenceDeps,
  params: {
    generationHarness: GenerationHarnessReceipt;
    height: number;
    resolved: ResolvedVideoGenerationRequest;
    runReferences?: readonly GenerationBriefReference[];
    width: number;
  },
): Promise<{
  brief?: VideoGenerationBrief;
  compiledDispatch?: Record<string, unknown>;
  evidence: VideoGenerationBriefPersistedEvidence;
  generationSource: string;
  referenceVideoSeconds: number;
}> {
  const { createVideoDto, model, referenceIds, user } = params.resolved;
  const {
    brief,
    dispatch: rawCompiledDispatch,
    evidence,
    generationSource,
  } = compileVideoGenerationBrief({
    createVideoDto,
    sourceVideo: params.resolved.sourceVideo,
    generationHarness: params.generationHarness,
    height: params.height,
    model,
    referenceIds,
    runReferences: params.runReferences,
    width: params.width,
  });
  const resolvedDispatch = rawCompiledDispatch
    ? await resolveCompiledDispatchReferenceUrls(
        deps,
        rawCompiledDispatch,
        user.organizationId,
        params.resolved.grantedAvatarOwners,
        model,
        params.resolved.audioReferenceUrls,
      )
    : undefined;
  return {
    brief,
    compiledDispatch: resolvedDispatch?.dispatch,
    evidence,
    generationSource,
    referenceVideoSeconds: resolvedDispatch?.referenceVideoSeconds ?? 0,
  };
}

/** Every ingredient the generation draws on, each listed once. */
export function collectGenerationSourceIds(
  createVideoDto: CreateVideoDto,
  referenceIds: readonly string[],
): string[] {
  return [
    ...new Set([
      ...referenceIds,
      ...(createVideoDto.sourceVideoId ? [createVideoDto.sourceVideoId] : []),
      ...(createVideoDto.endFrame ? [createVideoDto.endFrame] : []),
      ...(createVideoDto.videoReferences ?? []),
      ...(createVideoDto.audioReferences ?? []),
    ]),
  ];
}
