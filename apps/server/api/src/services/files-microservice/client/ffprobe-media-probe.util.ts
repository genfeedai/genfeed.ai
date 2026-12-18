import type {
  MediaProbe,
  MediaReadinessKind,
} from '@genfeedai/contracts/api-types/contracts';
import { readTrimmedStringOrNull } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  IFFprobeFormat,
  IFFprobeResult,
  IFFprobeStream,
} from '@genfeedai/contracts/interfaces';

export function toMediaProbe(
  probe: IFFprobeResult,
  kind: MediaReadinessKind,
): MediaProbe {
  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const videoStream = streams.find((stream) => stream.codec_type === 'video');
  const audioStream = streams.find((stream) => stream.codec_type === 'audio');
  const durationSeconds = readPositiveNumber(probe.format?.duration);

  return {
    audioCodec: readCodecName(audioStream),
    container: readTrimmedStringOrNull(probe.format?.format_name),
    // Still images have no meaningful duration; ffprobe reports either
    // nothing or a synthetic single-frame duration for them.
    durationSeconds: kind === 'image' ? null : durationSeconds,
    frameRate: kind === 'image' ? null : readFrameRate(videoStream),
    height: readPositiveInteger(videoStream?.height),
    kind,
    probedAt: new Date().toISOString(),
    sizeBytes: readNonNegativeInteger(probe.format?.size),
    videoBitrate:
      kind === 'video'
        ? readVideoBitrate(probe.format, videoStream, audioStream)
        : null,
    videoCodec: readCodecName(videoStream),
    width: readPositiveInteger(videoStream?.width),
  };
}

function readCodecName(stream: IFFprobeStream | undefined): string | null {
  return readTrimmedStringOrNull(stream?.codec_name)?.toLowerCase() ?? null;
}

/**
 * Coerce only what ffprobe actually emits: a JSON number, or the numeric
 * string it uses for `duration` and `size`. Everything else stays null.
 * `Number()` alone would turn `true` into 1 and `null` or `''` into 0, which
 * reads downstream as a measured dimension or a zero-byte file rather than
 * as missing metadata.
 */
function readFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function readPositiveNumber(value: unknown): number | null {
  const parsed = readFiniteNumber(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

function readPositiveInteger(value: unknown): number | null {
  const parsed = readPositiveNumber(value);
  return parsed === null ? null : Math.round(parsed);
}

function readNonNegativeInteger(value: unknown): number | null {
  const parsed = readFiniteNumber(value);
  return parsed !== null && parsed >= 0 ? Math.round(parsed) : null;
}

/**
 * Average video bitrate in bits per second. MP4 and MOV report it on the
 * stream; other containers only expose the total, so the audio share is taken
 * off the container bitrate, or off size over duration when that is absent.
 */
function readVideoBitrate(
  format: IFFprobeFormat | undefined,
  videoStream: IFFprobeStream | undefined,
  audioStream: IFFprobeStream | undefined,
): number | null {
  if (!videoStream) {
    return null;
  }
  const streamBitrate = readPositiveInteger(videoStream.bit_rate);
  if (streamBitrate !== null) {
    return streamBitrate;
  }
  const sizeBytes = readPositiveNumber(format?.size);
  const durationSeconds = readPositiveNumber(format?.duration);
  const totalBitrate =
    readPositiveNumber(format?.bit_rate) ??
    (sizeBytes !== null && durationSeconds !== null
      ? (sizeBytes * 8) / durationSeconds
      : null);
  return totalBitrate === null
    ? null
    : readPositiveInteger(
        totalBitrate - (readPositiveNumber(audioStream?.bit_rate) ?? 0),
      );
}

/**
 * The lower of ffprobe's two rates. `r_frame_rate` is a timestamp guess that
 * reads far too high on variable-rate recordings (120 for a 30 fps phone
 * clip), while `avg_frame_rate` can land just above the nominal rate (60.02).
 */
function readFrameRate(stream: IFFprobeStream | undefined): number | null {
  const rates = [stream?.r_frame_rate, stream?.avg_frame_rate].flatMap(
    (value) => parseRate(readTrimmedStringOrNull(value)) ?? [],
  );
  return rates.length > 0 ? Math.min(...rates) : null;
}

/** ffprobe reports a rate as a `numerator/denominator` string. */
function parseRate(raw: string | null): number | null {
  if (!raw) {
    return null;
  }
  const [numerator, denominator] = raw.split('/');
  const parsedNumerator = Number(numerator);
  const parsedDenominator = denominator === undefined ? 1 : Number(denominator);
  if (
    !Number.isFinite(parsedNumerator) ||
    !Number.isFinite(parsedDenominator) ||
    parsedDenominator === 0 ||
    parsedNumerator <= 0
  ) {
    return null;
  }
  return parsedNumerator / parsedDenominator;
}
