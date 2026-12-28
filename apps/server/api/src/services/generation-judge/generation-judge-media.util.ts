import type { EditorRenderAssessment } from '@genfeedai/contracts/api-types/contracts/video-qa-report.contract';
import {
  AD_DIALOGUE_MAX_WORD_ERROR_RATE,
  diffAdDialogue,
} from '@genfeedai/contracts/constants/ad-dialogue-diff';
import type {
  GenerationJudgeCheck,
  GenerationJudgeVerdict,
  GenerationRequestedMedia,
} from '@genfeedai/contracts/interfaces';
import type {
  VideoQaFailureCode,
  VideoQaReport,
  VideoQaSegment,
} from '@genfeedai/contracts/types';

/**
 * How far width divided by height may be from the request. Models round sizes
 * to their own grid, which moves the shape by a percent or two.
 */
export const SHAPE_TOLERANCE_SHARE = 0.05;
/** Models round a clip's length to whole seconds or frames. */
export const DURATION_TOLERANCE_SECONDS = 1;
/** A fault over this share of the file counts as the whole file. */
const WHOLE_LENGTH_SHARE = 0.95;
/** Brightness and colour steps (of 255) within which a picture is one flat colour. */
const BLANK_RANGE = 3;
/**
 * Below this the frame at a shot's place is another picture. The same frame
 * scores about 1. Provisional until recorded results show the usual spread.
 */
export const SHOT_MIN_SIMILARITY = 0.5;
/** Stage directions such as [whispers] or <break/> are not spoken. */
const UNSPOKEN_PATTERN = /\[[^\]]*\]|<[^>]*>/g;

const EXPORT_CHECKS: ReadonlyArray<
  [GenerationJudgeCheck['code'], readonly VideoQaFailureCode[], string]
> = [
  ['decode', ['DECODE_FAILED'], 'The file opens.'],
  ['black_frames', ['BLACK_FRAMES'], 'No black frames.'],
  ['freeze', ['FREEZE_FRAMES'], 'No frozen stretch.'],
  ['shape', ['RESOLUTION_MISMATCH'], 'The size is the one asked for.'],
  ['duration', ['DURATION_MISMATCH'], 'The length is the one planned.'],
  ['loudness', ['LOUDNESS_OFF_TARGET'], 'The loudness is on target.'],
  [
    'captions',
    ['CAPTION_TIMING_INVALID'],
    'The captions fit inside the video.',
  ],
];

export function toJudgeVerdict(
  checks: GenerationJudgeCheck[],
  isBroken: boolean,
  checkedAt: string,
): GenerationJudgeVerdict {
  return {
    checkedAt,
    checks,
    ...(isBroken ? { isBroken: true as const } : {}),
    state: checks.some((check) => check.passed === false)
      ? 'failed'
      : checks.some((check) => check.passed === null)
        ? 'unavailable'
        : 'passed',
    version: 1,
  };
}

export function isWholeLength(
  segments: readonly VideoQaSegment[],
  durationSeconds: number | null,
): boolean {
  if (!durationSeconds) return false;
  const covered = segments.reduce(
    (total, { end, start }) => total + end - start,
    0,
  );
  return covered >= durationSeconds * WHOLE_LENGTH_SHARE;
}

export function shapeCheck(
  { height, width }: Pick<VideoQaReport, 'height' | 'width'>,
  requested: GenerationRequestedMedia | undefined,
): GenerationJudgeCheck | undefined {
  if (!height || !width || !requested?.height || !requested.width)
    return undefined;
  const drift = Math.abs(
    width / height / (requested.width / requested.height) - 1,
  );
  const passed = drift <= SHAPE_TOLERANCE_SHARE;
  return {
    code: 'shape',
    message: passed
      ? `The shape is the one asked for (${width}x${height}).`
      : `The file is ${width}x${height}; ${requested.width}x${requested.height} was asked for.`,
    passed,
  };
}

export function durationCheck(
  { durationSeconds }: Pick<VideoQaReport, 'durationSeconds'>,
  requested: GenerationRequestedMedia | undefined,
): GenerationJudgeCheck | undefined {
  if (durationSeconds === null || !requested?.durationSeconds) return undefined;
  const passed =
    Math.abs(durationSeconds - requested.durationSeconds) <=
    DURATION_TOLERANCE_SECONDS;
  return {
    code: 'duration',
    message: `The file lasts ${durationSeconds.toFixed(1)}s; ${requested.durationSeconds}s was asked for.`,
    passed,
    score: durationSeconds,
    threshold: requested.durationSeconds,
  };
}

/** True when one flat colour fills the picture; null when it was not measured. */
export function isBlankPicture(detectLog: string): boolean | null {
  const ranges = ['Y', 'U', 'V'].map((channel) => {
    const [low, high] = ['MIN', 'MAX'].map((edge) =>
      Number(
        detectLog.match(
          new RegExp(`signalstats\\.${channel}${edge}=([\\d.]+)`),
        )?.[1] ?? Number.NaN,
      ),
    );
    return high - low;
  });
  if (ranges.some((range) => Number.isNaN(range))) return null;
  return ranges.every((range) => range <= BLANK_RANGE);
}

export function buildImageVerdict(
  detectLog: string,
  report: VideoQaReport,
  requested: GenerationRequestedMedia | undefined,
  checkedAt: string,
): GenerationJudgeVerdict {
  // A file that is no picture is still listed as one, without a size.
  const hasPicture = Boolean(report.width && report.height);
  const isBlank = isBlankPicture(detectLog);
  const shape = shapeCheck(report, requested);
  return toJudgeVerdict(
    [
      openCheck(report.decodeOk),
      ...(hasPicture
        ? [
            {
              code: 'blank' as const,
              message:
                isBlank === null
                  ? 'The picture could not be measured.'
                  : isBlank
                    ? 'The picture is one flat colour.'
                    : 'The picture is not blank.',
              passed: isBlank === null ? null : !isBlank,
            },
          ]
        : []),
      ...(shape ? [shape] : []),
    ],
    !hasPicture || isBlank === true,
    checkedAt,
  );
}

/**
 * `transcript` is what was heard, or null when the voice could not be
 * transcribed. A script in a language the comparison cannot split into words
 * is left unmeasured rather than failed.
 */
export function buildVoiceVerdict(
  report: VideoQaReport,
  isDecoded: boolean,
  speech: { script: string; transcript: string | null } | undefined,
  checkedAt: string,
): GenerationJudgeVerdict {
  const hasSound = report.streams.some(
    (stream) => stream.codecType === 'audio',
  );
  const isSilent = isSilentReport(report);
  const words = speech ? wordsCheck(speech) : undefined;
  return toJudgeVerdict(
    [
      openCheck(isDecoded && hasSound),
      ...(hasSound
        ? [
            {
              code: 'silence' as const,
              message: isSilent
                ? 'The voice is silent from start to end.'
                : 'The voice can be heard.',
              passed: !isSilent,
            },
          ]
        : []),
      ...(words ? [words.check] : []),
    ],
    !hasSound || isSilent || words?.isMissingWords === true,
    checkedAt,
  );
}

export function isSilentReport(report: VideoQaReport): boolean {
  return isWholeLength(
    report.signalAnalysis?.silenceSegments ?? [],
    report.durationSeconds,
  );
}

/** What only a video made of several clips can miss. */
export function buildFinishedVideoVerdict(
  verdict: GenerationJudgeVerdict,
  report: VideoQaReport,
  {
    isCaptionMissing,
    isMuted,
    isMusicAdded,
    shots,
  }: {
    /** Undefined when no captions were asked for. */
    isCaptionMissing?: boolean;
    /** The sound of the clips was left out on request; music stays. */
    isMuted: boolean;
    isMusicAdded: boolean;
    shots?: { hasSourceSound: boolean; similarities: Array<number | null> };
  },
): GenerationJudgeVerdict {
  const missing = (shots?.similarities ?? []).flatMap((similarity, index) =>
    similarity !== null && similarity < SHOT_MIN_SIMILARITY ? [index + 1] : [],
  );
  const isCompared = shots?.similarities.some((value) => value !== null);
  const hasClipSound = shots?.hasSourceSound === true;
  const isSoundExpected = isMusicAdded || (hasClipSound && !isMuted);
  const hasSound =
    report.streams.some((stream) => stream.codecType === 'audio') &&
    !isSilentReport(report);
  const checks: GenerationJudgeCheck[] = [
    ...(isCompared
      ? [
          {
            code: 'shots' as const,
            message:
              missing.length > 0
                ? `Not found where planned: shot ${missing.join(', ')} of ${shots?.similarities.length}.`
                : 'Every planned shot is there, in order.',
            passed: missing.length === 0,
          },
        ]
      : []),
    ...(isSoundExpected
      ? [
          {
            code: 'sound' as const,
            message: hasSound
              ? 'The video has sound.'
              : 'The video should have sound and has none.',
            passed: hasSound,
          },
        ]
      : []),
    // Captions come from what the clips say: silent clips have none to miss.
    ...(isCaptionMissing === undefined || !hasClipSound
      ? []
      : [
          {
            code: 'captions' as const,
            message: isCaptionMissing
              ? 'Captions were asked for and are missing.'
              : 'The captions are on the video.',
            passed: !isCaptionMissing,
          },
        ]),
  ];
  return toJudgeVerdict(
    [...verdict.checks, ...checks],
    verdict.isBroken === true || checks.some((check) => !check.passed),
    verdict.checkedAt,
  );
}

/** The verdict from what an editor export measured on its own file. */
export function buildExportVerdict(
  assessment: EditorRenderAssessment,
): GenerationJudgeVerdict {
  const { checkedAt } = assessment;
  if (assessment.state === 'unavailable')
    return { checkedAt, checks: [], state: 'unavailable', version: 1 };
  const { report } = assessment;
  const checks = EXPORT_CHECKS.map(([code, failureCodes, passMessage]) => {
    const failure = report.failures.find((item) =>
      failureCodes.includes(item.code),
    );
    return {
      code,
      message: failure ? failure.message.slice(0, 300) : passMessage,
      passed: !failure,
      ...(failure && failure.timestamp !== null
        ? { timestamp: failure.timestamp }
        : {}),
    };
  });
  return toJudgeVerdict(
    checks,
    !report.streams.some((stream) => stream.codecType === 'video') ||
      isWholeLength(report.blackSegments, report.durationSeconds) ||
      isWholeLength(report.freezeSegments, report.durationSeconds),
    checkedAt,
  );
}

function openCheck(passed: boolean): GenerationJudgeCheck {
  return {
    code: 'decode',
    message: passed ? 'The file opens.' : 'The file does not open cleanly.',
    passed,
  };
}

function wordsCheck({
  script,
  transcript,
}: {
  script: string;
  transcript: string | null;
}): { check: GenerationJudgeCheck; isMissingWords: boolean } {
  const diff =
    transcript === null
      ? null
      : diffAdDialogue(script.replace(UNSPOKEN_PATTERN, ' '), transcript);
  if (!diff || diff.expectedWordCount === 0)
    return {
      check: {
        code: 'words',
        message: 'The spoken words could not be compared with the script.',
        passed: null,
      },
      isMissingWords: false,
    };
  const passed = diff.wordErrorRate <= AD_DIALOGUE_MAX_WORD_ERROR_RATE;
  return {
    check: {
      code: 'words',
      message: passed
        ? 'The voice says its script.'
        : `The voice differs from its script: ${diff.removed.length} words missing, ${diff.changed.length} changed, ${diff.added.length} added of ${diff.expectedWordCount}.`,
      passed,
      score: Math.round(diff.wordErrorRate * 1000) / 1000,
      threshold: AD_DIALOGUE_MAX_WORD_ERROR_RATE,
    },
    isMissingWords:
      diff.removed.length / diff.expectedWordCount >
      AD_DIALOGUE_MAX_WORD_ERROR_RATE,
  };
}
