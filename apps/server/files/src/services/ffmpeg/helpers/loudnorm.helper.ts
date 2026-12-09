export interface LoudnormTargetOptions {
  /** Target integrated loudness in LUFS (default: -14). */
  targetLufs?: number;
  /** Target true peak in dBTP (default: -1.5). */
  truePeakDbtp?: number;
  /** Target loudness range in LU (default: 11). */
  lra?: number;
  /** Apply speech cleanup (80 Hz highpass + gentle compression + de-esser) before loudnorm. */
  isVoiceChainEnabled?: boolean;
}

export interface LoudnormMeasuredStats {
  inputI: string;
  inputTp: string;
  inputLra: string;
  inputThresh: string;
  targetOffset: string;
}

export const DEFAULT_LOUDNORM_TARGET: Required<LoudnormTargetOptions> = {
  isVoiceChainEnabled: false,
  lra: 11,
  targetLufs: -14,
  truePeakDbtp: -1.5,
};

function clampFinite(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

export function resolveLoudnormTarget(
  options: LoudnormTargetOptions = {},
): Required<LoudnormTargetOptions> {
  return {
    isVoiceChainEnabled: options.isVoiceChainEnabled === true,
    lra: clampFinite(options.lra, DEFAULT_LOUDNORM_TARGET.lra, 1, 20),
    targetLufs: clampFinite(
      options.targetLufs,
      DEFAULT_LOUDNORM_TARGET.targetLufs,
      -24,
      -8,
    ),
    truePeakDbtp: clampFinite(
      options.truePeakDbtp,
      DEFAULT_LOUDNORM_TARGET.truePeakDbtp,
      -6,
      -0.5,
    ),
  };
}

/**
 * Deterministic speech mastering prefix run prior to two-pass loudnorm when
 * voice processing is enabled: 80 Hz rumble roll-off, gentle 3:1 compression,
 * and mild sibilance control.
 */
export function buildVoiceChainFilter(): string {
  return 'highpass=f=80:poles=2,acompressor=threshold=-18dB:ratio=3:attack=10:release=150:knee=4,deesser=i=0.5';
}

export function buildLoudnormPass1Args(
  inputPath: string,
  options: LoudnormTargetOptions = {},
): string[] {
  const target = resolveLoudnormTarget(options);
  const filters: string[] = [];
  if (target.isVoiceChainEnabled) {
    filters.push(buildVoiceChainFilter());
  }
  filters.push(
    `loudnorm=I=${target.targetLufs}:TP=${target.truePeakDbtp}:LRA=${target.lra}:print_format=json`,
  );

  return [
    '-hide_banner',
    '-i',
    inputPath,
    '-vn',
    '-af',
    filters.join(','),
    '-f',
    'null',
    '-',
  ];
}

export function parseLoudnormPass1Stats(
  stderr: string,
): LoudnormMeasuredStats | null {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }
  try {
    const parsed = JSON.parse(stderr.slice(start, end + 1)) as Record<
      string,
      unknown
    >;
    const inputI = typeof parsed.input_i === 'string' ? parsed.input_i : null;
    const inputTp =
      typeof parsed.input_tp === 'string' ? parsed.input_tp : null;
    const inputLra =
      typeof parsed.input_lra === 'string' ? parsed.input_lra : null;
    const inputThresh =
      typeof parsed.input_thresh === 'string' ? parsed.input_thresh : null;
    const targetOffset =
      typeof parsed.target_offset === 'string' ? parsed.target_offset : null;
    if (!inputI || !inputTp || !inputLra || !inputThresh || !targetOffset) {
      return null;
    }
    return { inputI, inputLra, inputThresh, inputTp, targetOffset };
  } catch {
    return null;
  }
}

export function buildTwoPassLoudnormFilter(
  stats: LoudnormMeasuredStats | null,
  options: LoudnormTargetOptions = {},
): string {
  const target = resolveLoudnormTarget(options);
  const filters: string[] = [];
  if (target.isVoiceChainEnabled) {
    filters.push(buildVoiceChainFilter());
  }
  if (stats) {
    filters.push(
      `loudnorm=I=${target.targetLufs}:TP=${target.truePeakDbtp}:LRA=${target.lra}:measured_I=${stats.inputI}:measured_TP=${stats.inputTp}:measured_LRA=${stats.inputLra}:measured_thresh=${stats.inputThresh}:offset=${stats.targetOffset}:linear=true:print_format=summary`,
    );
  } else {
    filters.push(
      `loudnorm=I=${target.targetLufs}:TP=${target.truePeakDbtp}:LRA=${target.lra}`,
    );
  }
  return filters.join(',');
}

export function buildLoudnormPass2Args(
  inputPath: string,
  outputPath: string,
  stats: LoudnormMeasuredStats | null,
  options: LoudnormTargetOptions = {},
): string[] {
  return [
    '-hide_banner',
    '-y',
    '-i',
    inputPath,
    '-c:v',
    'copy',
    '-af',
    buildTwoPassLoudnormFilter(stats, options),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-movflags',
    '+faststart',
    outputPath,
  ];
}
