import {
  KLING_V4_5_VIDEO_COMPILER_ID,
  KLING_VIDEO_COMPILER_ID,
  REMAINING_VIDEO_COMPILER_VERSION,
} from '@genfeedai/contracts/api-types/contracts/video-generation-brief-compiler.contract';
import { buildRemainingVideoCapabilityProfile } from '@genfeedai/contracts/api-types/contracts/video-generation-capability-profile-remaining.contract';
import { ASPECT_RATIOS, MODEL_KEYS } from '@genfeedai/contracts/constants';
import { getDefaultVideoResolution } from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import { requireProviderVideoInputLimits } from './provider-video-input-limits';
import type { RemainingVideoGenerationBriefFamily } from './remaining-video-generation-brief-families';

function klingV4Profile(
  id: string,
  modelKey: string,
  nativeFields: string[],
): ReturnType<typeof buildRemainingVideoCapabilityProfile> {
  const limits = requireProviderVideoInputLimits(modelKey);
  return buildRemainingVideoCapabilityProfile({
    defaultResolution: getDefaultVideoResolution(modelKey),
    id,
    maxReferences: limits.imagesInTotal,
    maxSeconds: limits.clipSeconds.max,
    maxVideoReferences: limits.referenceVideoCount,
    minSeconds: limits.clipSeconds.min,
    modelKey,
    nativeFields,
  });
}

/**
 * Kling 4.0 takes `resolution` (720p or 1080p), not V3's `mode`, and keeps its
 * still references in `reference_images` beside the first and last frames.
 * Reference videos ride `reference_videos`. Flash has no end frame and no
 * resolution input (720p only). Kling 4.5 Preview runs on fal with its own
 * compiler and takes first and last frames only.
 */
export const KLING_V4_VIDEO_GENERATION_BRIEF_FAMILIES: readonly RemainingVideoGenerationBriefFamily[] =
  [
    {
      compilerId: KLING_VIDEO_COMPILER_ID,
      compilerVersion: REMAINING_VIDEO_COMPILER_VERSION,
      profiles: [
        klingV4Profile(
          'kling-v4-capability',
          MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
          [
            'start_image',
            'end_image',
            'reference_images',
            'reference_videos',
            'base_video',
          ],
        ),
      ],
      spec: {
        aspectRatioField: 'aspect_ratio',
        durationField: 'duration',
        extraReferenceField: 'reference_images',
        firstFrameField: 'start_image',
        lastFrameField: 'end_image',
        modelLabel: 'Kling',
        resolutionField: 'resolution',
        videoReferenceField: 'reference_videos',
      },
    },
    {
      compilerId: KLING_VIDEO_COMPILER_ID,
      compilerVersion: REMAINING_VIDEO_COMPILER_VERSION,
      profiles: [
        klingV4Profile(
          'kling-v4-flash-capability',
          MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH,
          ['start_image', 'reference_images', 'reference_videos', 'base_video'],
        ),
      ],
      spec: {
        aspectRatioField: 'aspect_ratio',
        durationField: 'duration',
        extraReferenceField: 'reference_images',
        firstFrameField: 'start_image',
        modelLabel: 'Kling',
        videoReferenceField: 'reference_videos',
      },
    },
    {
      compilerId: KLING_V4_5_VIDEO_COMPILER_ID,
      compilerVersion: REMAINING_VIDEO_COMPILER_VERSION,
      profiles: [
        buildRemainingVideoCapabilityProfile({
          aspectRatios: ASPECT_RATIOS.KLING_4_5,
          defaultResolution: getDefaultVideoResolution(
            MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
          ),
          defaultSeconds: 10,
          id: 'fal-kling-v4-5-preview-capability',
          maxReferences: 1,
          maxSeconds: 45,
          minSeconds: 3,
          modelKey: MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
          nativeFields: ['image_url', 'end_image_url'],
          seedSupported: false,
        }),
      ],
      spec: {
        aspectRatioField: 'aspect_ratio',
        durationField: 'duration',
        extraDefaults: { enable_safety_checker: true },
        firstFrameField: 'image_url',
        lastFrameField: 'end_image_url',
        modelLabel: 'Kling 4.5 Preview',
        resolutionField: 'resolution',
      },
    },
  ];
