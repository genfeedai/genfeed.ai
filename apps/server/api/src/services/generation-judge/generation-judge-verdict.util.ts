import {
  durationCheck,
  isWholeLength,
  shapeCheck,
  toJudgeVerdict,
} from '@api/services/generation-judge/generation-judge-media.util';
import type {
  GenerationJudgeCheck,
  GenerationJudgeVerdict,
  GenerationRequestedMedia,
} from '@genfeedai/contracts/interfaces';
import type { VideoQaReport } from '@genfeedai/contracts/types';
import { parseFfprobeStreams } from '@genfeedai/workflows/video-qa';

/**
 * Below this the clip's last frame is reported as not landing on the
 * requested end frame. Measured on 128 px grey squares: the same frame scores
 * about 1, an unrelated image under 0.3. Provisional until the judge
 * calibration (#4924) sets it from rated clips.
 */
export const END_FRAME_MIN_SIMILARITY = 0.5;
/** A bar or gutter thinner than this share of a side is not reported. */
export const BORDER_MIN_SHARE = 0.03;

const CROP_PATTERN = /crop=(\d+):(\d+):(\d+):(\d+)/g;

export interface GenerationJudgeInspection {
  decodeOk: boolean;
  detectLog: string;
  endFrameSsim?: number | null;
  isEndFrameRequired?: boolean;
  probeJson: string;
  /** The shape and length asked for; a check without one is left out. */
  requested?: GenerationRequestedMedia;
}

/** The largest picture area cropdetect found, as bars on each side, in pixels. */
export function readBorders(
  detectLog: string,
  width: number | null,
  height: number | null,
): { bottom: number; left: number; right: number; top: number } | null {
  if (!width || !height) return null;
  let last: RegExpExecArray | null = null;
  for (const match of detectLog.matchAll(CROP_PATTERN)) last = match;
  if (!last) return null;
  const [cropWidth, cropHeight, x, y] = last.slice(1).map(Number);
  return {
    bottom: Math.max(0, height - cropHeight - y),
    left: Math.max(0, x),
    right: Math.max(0, width - cropWidth - x),
    top: Math.max(0, y),
  };
}

function reportCheck(
  report: VideoQaReport,
  code: 'DECODE_FAILED' | 'BLACK_FRAMES' | 'FREEZE_FRAMES',
  check: GenerationJudgeCheck['code'],
  passMessage: string,
): GenerationJudgeCheck {
  const failure = report.failures.find((item) => item.code === code);
  if (!failure) return { code: check, message: passMessage, passed: true };
  return {
    code: check,
    message: failure.message.slice(0, 300),
    passed: false,
    ...(failure.timestamp !== null ? { timestamp: failure.timestamp } : {}),
  };
}

function bordersCheck(
  inspection: GenerationJudgeInspection,
): GenerationJudgeCheck | undefined {
  const probe = parseFfprobeStreams(inspection.probeJson);
  const bars = readBorders(inspection.detectLog, probe.width, probe.height);
  if (!bars || !probe.width || !probe.height) return undefined;
  const vertical = bars.top + bars.bottom;
  const horizontal = bars.left + bars.right;
  const hasBars =
    vertical >= probe.height * BORDER_MIN_SHARE ||
    horizontal >= probe.width * BORDER_MIN_SHARE;
  return {
    code: 'borders',
    message: hasBars
      ? `The picture has bars or gutters: ${bars.top} px top, ${bars.bottom} px bottom, ${bars.left} px left, ${bars.right} px right of ${probe.width}x${probe.height}.`
      : 'The picture fills the frame.',
    passed: !hasBars,
  };
}

function endFrameCheck(
  similarity: number | null | undefined,
): GenerationJudgeCheck | undefined {
  if (typeof similarity !== 'number') return undefined;
  const score = Math.round(similarity * 1000) / 1000;
  const passed = score >= END_FRAME_MIN_SIMILARITY;
  return {
    code: 'end_frame',
    message: passed
      ? `The clip lands on the requested end frame (similarity ${score}).`
      : `The clip does not land on the requested end frame (similarity ${score}, needs ${END_FRAME_MIN_SIMILARITY}).`,
    passed,
    score,
    threshold: END_FRAME_MIN_SIMILARITY,
  };
}

/** The verdict from one inspection: every check that could run, in a fixed order. */
export function buildGenerationJudgeVerdict(
  inspection: GenerationJudgeInspection,
  report: VideoQaReport,
  checkedAt: string,
): GenerationJudgeVerdict {
  const checks = [
    reportCheck(report, 'DECODE_FAILED', 'decode', 'The clip decodes.'),
    reportCheck(report, 'BLACK_FRAMES', 'black_frames', 'No black frames.'),
    reportCheck(report, 'FREEZE_FRAMES', 'freeze', 'No frozen stretch.'),
    bordersCheck(inspection) ?? {
      code: 'borders' as const,
      passed: null,
      message: 'Border detection unavailable.',
    },
    endFrameCheck(inspection.endFrameSsim) ??
      (inspection.isEndFrameRequired
        ? {
            code: 'end_frame' as const,
            passed: null,
            message: 'Requested end-frame comparison unavailable.',
          }
        : undefined),
    ...(report.streams.some((stream) => stream.codecType === 'audio')
      ? [
          {
            code: 'loudness' as const,
            passed:
              report.loudnessLufs === null
                ? null
                : !report.failures.some(
                    (failure) => failure.code === 'LOUDNESS_OFF_TARGET',
                  ),
            message:
              report.loudnessLufs === null
                ? 'Audio loudness measurement unavailable.'
                : `Integrated loudness ${report.loudnessLufs} LUFS; target ${report.loudnessTargetLufs} LUFS.`,
            ...(report.loudnessLufs === null
              ? {}
              : {
                  score: report.loudnessLufs,
                  threshold: report.loudnessTargetLufs,
                }),
          },
        ]
      : []),
    shapeCheck(report, inspection.requested),
    durationCheck(report, inspection.requested),
  ].filter((check): check is GenerationJudgeCheck => check !== undefined);
  return toJudgeVerdict(
    checks,
    !report.streams.some((stream) => stream.codecType === 'video') ||
      isWholeLength(report.blackSegments, report.durationSeconds) ||
      isWholeLength(report.freezeSegments, report.durationSeconds),
    checkedAt,
  );
}
