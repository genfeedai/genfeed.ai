import { buildCaptionBurnStyleFromConfig } from '@api/collections/workflows/utils/caption-burn-style.util';
import {
  type ClipperCaptionStyle,
  type ICaptionBurnStyle,
  isClipperCaptionStyle,
} from '@genfeedai/contracts/interfaces';

export interface RawCutCaptionProfile {
  audio?: {
    lra?: number;
    targetLufs?: number;
    truePeakDbtp?: number;
    voiceChain?: boolean;
  };
  style: ICaptionBurnStyle;
}

export function buildRawCutCaptionStyle(chosen: unknown, isPodcast: boolean) {
  const preset: ClipperCaptionStyle = isClipperCaptionStyle(chosen)
    ? chosen
    : 'default';
  return buildCaptionBurnStyleFromConfig(
    isPodcast
      ? {
          activeWordColor: '#E83B3B',
          bottomAnchorRatio: 0.78,
          fontColor: '#FFFFFF',
          maxWordsPerGroup: 4,
          textCase: 'upper',
          position: 'bottom',
        }
      : {
          style: preset === 'default' ? 'dynamic' : preset,
        },
  );
}

export function buildRawCutCaptionParams(
  captions: RawCutCaptionProfile,
  captionSrt: string,
  s3Key: string,
) {
  return {
    captionContent: captionSrt,
    captionStyle: captions.style,
    ...(captions.audio
      ? {
          isLoudnormEnabled: true,
          isVoiceChainEnabled: captions.audio.voiceChain === true,
          loudnessLra: captions.audio.lra,
          loudnessTargetLufs: captions.audio.targetLufs,
          loudnessTruePeakDbtp: captions.audio.truePeakDbtp,
        }
      : {}),
    // Completion reads the stored copy by key, never the render's local file.
    isPersistedOutputOnly: true,
    s3Key,
  };
}
