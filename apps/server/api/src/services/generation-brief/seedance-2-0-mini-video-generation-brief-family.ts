import {
  REMAINING_VIDEO_COMPILER_VERSION,
  SEEDANCE_2_0_MINI_VIDEO_COMPILER_ID,
} from '@genfeedai/contracts/api-types/contracts/video-generation-brief-compiler.contract';
import { buildRemainingVideoCapabilityProfile } from '@genfeedai/contracts/api-types/contracts/video-generation-capability-profile-remaining.contract';
import { ASPECT_RATIOS, MODEL_KEYS } from '@genfeedai/contracts/constants';
import { getDefaultVideoResolution } from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import type { RemainingVideoGenerationBriefFamily } from './remaining-video-generation-brief-families';

/**
 * ByteDance Seedance 2.0 Mini on fal, the reference endpoint: 4-15s video at
 * 480p or 720p with native audio, guided by up to 9 stills (`image_urls`) and
 * 3 clips (`video_urls`). The prompt names them @Image1 and @Video1.
 */
export const SEEDANCE_2_0_MINI_VIDEO_GENERATION_BRIEF_FAMILY: RemainingVideoGenerationBriefFamily =
  {
    compilerId: SEEDANCE_2_0_MINI_VIDEO_COMPILER_ID,
    compilerVersion: REMAINING_VIDEO_COMPILER_VERSION,
    isReferenceOnly: true,
    profiles: [
      buildRemainingVideoCapabilityProfile({
        aspectRatios: ASPECT_RATIOS.SEEDANCE,
        audioSupported: true,
        defaultAspectRatio: '16:9',
        defaultResolution: getDefaultVideoResolution(
          MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI,
        ),
        defaultSeconds: 5,
        id: 'fal-seedance-2-0-mini-capability',
        maxReferences: 9,
        maxSeconds: 15,
        maxVideoReferences: 3,
        minSeconds: 4,
        modelKey: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI,
        nativeFields: ['image_urls', 'video_urls'],
        seedSupported: false,
      }),
    ],
    spec: {
      aspectRatioField: 'aspect_ratio',
      durationField: 'duration',
      extraReferenceField: 'image_urls',
      modelLabel: 'Seedance 2.0 Mini',
      resolutionField: 'resolution',
      videoReferenceField: 'video_urls',
    },
  };
