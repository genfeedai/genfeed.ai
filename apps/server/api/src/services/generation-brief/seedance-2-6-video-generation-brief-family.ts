import {
  REMAINING_VIDEO_COMPILER_VERSION,
  SEEDANCE_2_6_VIDEO_COMPILER_ID,
} from '@genfeedai/contracts/api-types/contracts/video-generation-brief-compiler.contract';
import { buildRemainingVideoCapabilityProfile } from '@genfeedai/contracts/api-types/contracts/video-generation-capability-profile-remaining.contract';
import { ASPECT_RATIOS, MODEL_KEYS } from '@genfeedai/contracts/constants';
import { getDefaultVideoResolution } from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import type { RemainingVideoGenerationBriefFamily } from './remaining-video-generation-brief-families';

/**
 * ByteDance Seedance 2.6 on fal: 4-30s video up to 4K with native audio from
 * text, a first frame with an optional last frame (`image_url` /
 * `end_image_url`), or up to 30 reference stills (`image_urls`). Frames and
 * reference stills run on separate fal endpoints and cannot be combined.
 */
export const SEEDANCE_2_6_VIDEO_GENERATION_BRIEF_FAMILY: RemainingVideoGenerationBriefFamily =
  {
    compilerId: SEEDANCE_2_6_VIDEO_COMPILER_ID,
    compilerVersion: REMAINING_VIDEO_COMPILER_VERSION,
    profiles: [
      buildRemainingVideoCapabilityProfile({
        aspectRatios: ASPECT_RATIOS.SEEDANCE,
        audioSupported: true,
        defaultAspectRatio: '16:9',
        defaultResolution: getDefaultVideoResolution(
          MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
        ),
        defaultSeconds: 5,
        id: 'fal-seedance-2-6-capability',
        maxReferences: 30,
        maxSeconds: 30,
        minSeconds: 4,
        modelKey: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
        nativeFields: ['image_url', 'end_image_url', 'image_urls'],
        seedSupported: false,
      }),
    ],
    spec: {
      aspectRatioField: 'aspect_ratio',
      durationField: 'duration',
      extraReferenceField: 'image_urls',
      firstFrameField: 'image_url',
      lastFrameField: 'end_image_url',
      modelLabel: 'Seedance 2.6',
      resolutionField: 'resolution',
    },
  };
