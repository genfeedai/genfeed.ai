import type {
  FFprobeData,
  FFprobeStream,
} from '@files/shared/interfaces/ffmpeg.interfaces';

/**
 * The output of a `-c copy` join carries one decoder configuration and one
 * timebase: the first segment's. Every field here feeds one of the two.
 */
const JOIN_KEYS = [
  'codec_name',
  'profile',
  'level',
  'width',
  'height',
  'pix_fmt',
  'sample_aspect_ratio',
  'field_order',
  'has_b_frames',
  'color_range',
  'color_space',
  'color_transfer',
  'color_primaries',
  'r_frame_rate',
  'time_base',
] as const satisfies readonly (keyof FFprobeStream)[];

/** Without these a probe says too little to trust a join to it. */
const REQUIRED_KEYS = [
  'codec_name',
  'width',
  'height',
  'pix_fmt',
  'r_frame_rate',
  'time_base',
] as const satisfies readonly (typeof JOIN_KEYS)[number][];

/** Displayed rotation is container metadata, so a copy would spread it. */
function isRotated(stream: FFprobeStream): boolean {
  return (
    Number(stream.tags?.rotate ?? 0) !== 0 ||
    (stream.side_data_list ?? []).some(({ rotation }) => Boolean(rotation))
  );
}

/**
 * Whether silent, single-stream segments can be joined without re-encoding:
 * each holds exactly one video stream, and all of them were encoded alike.
 */
export function canJoinByStreamCopy(probes: FFprobeData[]): boolean {
  const streams = probes.map((probe) =>
    probe.streams.length === 1 && probe.streams[0].codec_type === 'video'
      ? probe.streams[0]
      : undefined,
  );
  const [first] = streams;
  if (!first || REQUIRED_KEYS.some((key) => first[key] === undefined)) {
    return false;
  }
  return streams.every(
    (stream) =>
      stream !== undefined &&
      !isRotated(stream) &&
      JOIN_KEYS.every((key) => stream[key] === first[key]),
  );
}
