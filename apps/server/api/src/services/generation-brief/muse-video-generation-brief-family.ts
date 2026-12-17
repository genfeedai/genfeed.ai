import {
  MUSE_VIDEO_COMPILER_ID,
  REMAINING_VIDEO_COMPILER_VERSION,
} from '@genfeedai/contracts/api-types/contracts/video-generation-brief-compiler.contract';
import { buildRemainingVideoCapabilityProfile } from '@genfeedai/contracts/api-types/contracts/video-generation-capability-profile-remaining.contract';
import { ASPECT_RATIOS, MODEL_KEYS } from '@genfeedai/contracts/constants';
import { getDefaultVideoResolution } from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import type { RemainingVideoGenerationBriefFamily } from './remaining-video-generation-brief-families';

/**
 * Meta Muse Video 2 on fal: 4-30s 720p video with native audio from text,
 * a first frame (`image`), or up to 20 reference stills (`reference_images`).
 */
export const MUSE_VIDEO_GENERATION_BRIEF_FAMILY: RemainingVideoGenerationBriefFamily =
  {
    compilerId: MUSE_VIDEO_COMPILER_ID,
    compilerVersion: REMAINING_VIDEO_COMPILER_VERSION,
    profiles: [
      buildRemainingVideoCapabilityProfile({
        aspectRatios: ASPECT_RATIOS.MUSE_VIDEO_2,
        audioSupported: true,
        defaultAspectRatio: '16:9',
        defaultResolution: getDefaultVideoResolution(
          MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
        ),
        defaultSeconds: 5,
        id: 'fal-muse-video-2-capability',
        // The image endpoint's limit, the lowest of the three.
        maxCharacters: 9_964,
        maxReferences: 20,
        maxSeconds: 30,
        maxVideoReferences: 0,
        minSeconds: 4,
        modelKey: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
        nativeFields: ['image', 'reference_images'],
        seedSupported: false,
      }),
    ],
    spec: {
      aspectRatioField: 'aspect_ratio',
      durationField: 'duration',
      extraReferenceField: 'reference_images',
      firstFrameField: 'image',
      modelLabel: 'Muse Video 2',
      resolutionField: 'resolution',
    },
  };
