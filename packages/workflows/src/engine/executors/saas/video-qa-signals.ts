import type {
  VideoQaFailure,
  VideoQaSegment,
} from '@genfeedai/contracts/types';
import { z } from 'zod';

const segmentSchema = z
  .object({ start: z.number().nonnegative(), end: z.number().nonnegative() })
  .refine((value) => value.end > value.start, 'Segment end must follow start');
export const videoQaSignalPolicySchema = z.object({
  maximumTruePeakDbfs: z.number().max(0).optional(),
  maximumSilenceSeconds: z.number().min(0.1).optional(),
  allowedBlackSegments: z.array(segmentSchema).optional(),
  allowedFreezeSegments: z.array(segmentSchema).optional(),
  beatTimestamps: z.array(z.number().nonnegative()).optional(),
  captionCues: z
    .array(z.object({ start: z.number(), end: z.number(), text: z.string() }))
    .optional(),
  minimumCaptionSeconds: z.number().positive().optional(),
  isCaptionOverlapAllowed: z.boolean().optional(),
});
export type VideoQaSignalPolicy = z.infer<typeof videoQaSignalPolicySchema>;

export function isIntentionalSegment(
  segment: VideoQaSegment,
  allowed: readonly VideoQaSegment[] = [],
): boolean {
  return allowed.some(
    (window) => window.start <= segment.start && window.end >= segment.end,
  );
}

/** Times of the hard cuts in a files-service `detectLog`, in order. */
export function parseSceneCutSeconds(
  detectLog: string,
  durationSeconds: number | null,
): number[] {
  return [
    ...new Set(
      [...detectLog.matchAll(/\bpts_time:\s*([\d.]+)/g)]
        .map((match) => Number(match[1]))
        .filter(
          (time) =>
            time > 0 && (durationSeconds === null || time < durationSeconds),
        ),
    ),
  ].sort((a, b) => a - b);
}

export function analyzeVideoQaSignals(input: {
  detectLog: string;
  loudnessLog: string | null;
  durationSeconds: number | null;
  hasAudio: boolean;
  policy: VideoQaSignalPolicy;
}) {
  const { policy, durationSeconds } = input;
  const failures: VideoQaFailure[] = [];
  const peaks = [
    ...(input.loudnessLog ?? '').matchAll(/\bPeak:\s*(-?[\d.]+)\s*dBFS/g),
  ];
  const rawPeak = Number(peaks.at(-1)?.[1]);
  const truePeakDbfs = Number.isFinite(rawPeak) ? rawPeak : null;
  const silenceSegments: VideoQaSegment[] = [];
  let silenceStart: number | null = null;
  for (const match of (input.loudnessLog ?? '').matchAll(
    /silence_(start|end):\s*([\d.]+)/g,
  )) {
    const time = Number(match[2]);
    if (match[1] === 'start') silenceStart = time;
    else if (silenceStart !== null) {
      silenceSegments.push({ start: silenceStart, end: time });
      silenceStart = null;
    }
  }
  if (silenceStart !== null && durationSeconds !== null)
    silenceSegments.push({ start: silenceStart, end: durationSeconds });
  const sceneCuts = parseSceneCutSeconds(input.detectLog, durationSeconds);
  const boundaries = [
    0,
    ...sceneCuts,
    ...(durationSeconds === null ? [] : [durationSeconds]),
  ];
  const shotDurations = boundaries
    .slice(1)
    .map((end, index) => end - boundaries[index]);
  const beats = policy.beatTimestamps;
  const beatCutOffsetsMs = beats?.length
    ? sceneCuts.map(
        (cut) =>
          beats.reduce(
            (nearest, beat) => Math.min(nearest, Math.abs(cut - beat)),
            Infinity,
          ) * 1000,
      )
    : null;
  if (input.hasAudio && policy.maximumTruePeakDbfs !== undefined) {
    if (truePeakDbfs === null)
      failures.push({
        code: 'AUDIO_ANALYSIS_UNAVAILABLE',
        message: 'True-peak measurement unavailable.',
        timestamp: null,
      });
    else if (truePeakDbfs > policy.maximumTruePeakDbfs)
      failures.push({
        code: 'TRUE_PEAK_EXCEEDED',
        message: `True peak ${truePeakDbfs} dBFS exceeds ${policy.maximumTruePeakDbfs} dBFS.`,
        timestamp: null,
      });
  }
  for (const segment of silenceSegments) {
    if (
      policy.maximumSilenceSeconds !== undefined &&
      segment.end - segment.start > policy.maximumSilenceSeconds
    )
      failures.push({
        code: 'SILENCE_TOO_LONG',
        message: `Silence lasts ${(segment.end - segment.start).toFixed(2)}s.`,
        timestamp: segment.start,
      });
  }
  const cues = [...(policy.captionCues ?? [])].sort(
    (a, b) => a.start - b.start,
  );
  let occupiedUntil = 0;
  for (const cue of cues) {
    if (
      cue.start < 0 ||
      cue.end <= cue.start ||
      (durationSeconds !== null && cue.end > durationSeconds) ||
      (!policy.isCaptionOverlapAllowed && cue.start < occupiedUntil) ||
      (policy.minimumCaptionSeconds !== undefined &&
        cue.end - cue.start < policy.minimumCaptionSeconds)
    ) {
      failures.push({
        code: 'CAPTION_TIMING_INVALID',
        message:
          'Declared caption timing is outside the clip, overlaps, or violates the supplied dwell-time policy.',
        timestamp: Math.max(0, cue.start),
      });
    }
    occupiedUntil = Math.max(occupiedUntil, cue.end);
  }
  return {
    failures,
    truePeakDbfs,
    silenceSegments,
    sceneCuts,
    shotDurations,
    beatCutOffsetsMs,
    cutsPerMinute:
      durationSeconds && durationSeconds > 0
        ? (sceneCuts.length * 60) / durationSeconds
        : null,
    captionEvidence: policy.captionCues
      ? ('declared-cues' as const)
      : ('not_assessed' as const),
    rhythmVerdict: 'not_assessed' as const,
  };
}
