import type {
  MediaProbe,
  MediaReadinessDiagnostic,
  PlatformMediaSpec,
} from '@genfeedai/contracts/api-types/contracts';
import { orientVideoSpec } from '@genfeedai/contracts/constants';
import type { IChannelVideoTarget } from '@genfeedai/contracts/interfaces';

const AUDIO_BITRATE = 128_000;
/** Encoders overshoot their target, so aim below the documented ceilings. */
const BITRATE_HEADROOM = 0.8;
const FILE_SIZE_HEADROOM = 0.92;
/** Below this the picture falls apart; refuse instead of shipping mush. */
const MIN_VIDEO_BITRATE = 500_000;

/** Re-encoding fixes these without touching what the video shows. */
const CONVERTIBLE_PROPERTIES: ReadonlySet<
  MediaReadinessDiagnostic['property']
> = new Set([
  'audioCodec',
  'container',
  'frameRate',
  'videoBitrate',
  'videoCodec',
]);
/**
 * Only the upper limit of these can be met: going up would mean upscaling or
 * padding the file.
 */
const SHRINKABLE_PROPERTIES: ReadonlySet<MediaReadinessDiagnostic['property']> =
  new Set(['fileSize', 'height', 'width']);

function isConvertible({ code, property }: MediaReadinessDiagnostic): boolean {
  return (
    CONVERTIBLE_PROPERTIES.has(property) ||
    (SHRINKABLE_PROPERTIES.has(property) && code.endsWith('_above_maximum'))
  );
}

function planFrameRate(
  spec: PlatformMediaSpec,
  frameRate: number | null,
): number | undefined {
  if (frameRate === null) {
    return undefined;
  }
  if (spec.maxFrameRate !== undefined && frameRate > spec.maxFrameRate) {
    return spec.maxFrameRate;
  }
  if (spec.minFrameRate !== undefined && frameRate < spec.minFrameRate) {
    return Math.ceil(spec.minFrameRate);
  }
  return undefined;
}

function planVideoBitrate(
  spec: PlatformMediaSpec,
  probe: MediaProbe,
): number | undefined {
  const ceilings: number[] = [];
  // A file-size budget alone overflows FFmpeg's signed 32-bit maxrate on
  // short X clips. Allow twice the recommended 5 Mbps for 60 fps encodes.
  if (spec.platform === 'twitter') ceilings.push(10_000_000);
  if (spec.maxVideoBitrate !== undefined) {
    ceilings.push(spec.maxVideoBitrate * BITRATE_HEADROOM);
  }
  if (spec.maxFileSizeBytes !== undefined && probe.durationSeconds) {
    ceilings.push(
      (spec.maxFileSizeBytes * 8 * FILE_SIZE_HEADROOM) / probe.durationSeconds -
        AUDIO_BITRATE,
    );
  }
  return ceilings.length > 0 ? Math.floor(Math.min(...ceilings)) : undefined;
}

/** Shrinking a very long or tall shape can push its other side under the minimum. */
function isTooSmallOnceShrunk(
  spec: PlatformMediaSpec,
  { height, width }: MediaProbe,
): boolean {
  if (!height || !width) {
    return false;
  }
  const scale = Math.min(
    1,
    (spec.maxWidth ?? width) / width,
    (spec.maxHeight ?? height) / height,
  );
  return (
    Math.floor(width * scale) < (spec.minWidth ?? 0) ||
    Math.floor(height * scale) < (spec.minHeight ?? 0)
  );
}

/**
 * The encode that brings a video inside `spec`, or null when it needs none or
 * when no encode can fix it without changing the content: a video that is too
 * long, too short, too small or the wrong shape is never trimmed, padded,
 * cropped or upscaled.
 */
export function planChannelVideoConversion(params: {
  blockers: readonly MediaReadinessDiagnostic[];
  probe: MediaProbe | null;
  spec: PlatformMediaSpec | undefined;
}): IChannelVideoTarget | null {
  const { blockers, probe } = params;
  const spec = params.spec && probe && orientVideoSpec(params.spec, probe);
  if (
    !spec?.isConversionEnabled ||
    !probe ||
    blockers.length === 0 ||
    !blockers.every(isConvertible) ||
    isTooSmallOnceShrunk(spec, probe)
  ) {
    return null;
  }

  const maxVideoBitrate = planVideoBitrate(spec, probe);
  if (maxVideoBitrate !== undefined && maxVideoBitrate < MIN_VIDEO_BITRATE) {
    return null;
  }

  return {
    audioBitrate: AUDIO_BITRATE,
    frameRate: planFrameRate(spec, probe.frameRate),
    maxHeight: spec.maxHeight,
    maxVideoBitrate,
    maxWidth: spec.maxWidth,
    platform: spec.platform,
  };
}
