import { VideoTransition } from '@genfeedai/contracts';
import {
  AD_DIALOGUE_MAX_WORD_ERROR_RATE,
  diffAdDialogue,
} from '@genfeedai/contracts/constants/ad-dialogue-diff';
import type {
  IVideoMergeSettings,
  OutputFileCheck,
  OutputFileVerdict,
  RequestedFile,
} from '@genfeedai/contracts/interfaces';
import type { VideoQaReport, VideoQaSegment } from '@genfeedai/contracts/types';

/**
 * How far width divided by height may be from the request. Models round sizes
 * to their own grid, which moves the shape by a percent or two.
 */
const SHAPE_TOLERANCE_SHARE = 0.05;
/** Models round a clip's length to whole seconds or frames. */
const DURATION_TOLERANCE_SECONDS = 1;
/** A fault over this share of the file counts as the whole file. */
const WHOLE_LENGTH_SHARE = 0.95;
/** Brightness and colour steps (of 255) within which a picture is one flat colour. */
const BLANK_RANGE = 3;
/**
 * Below this the frame at a shot's place is another picture. The same frame
 * scores about 1. Provisional until recorded results show the usual spread.
 */
const SHOT_MIN_SIMILARITY = 0.5;
/** What the merge worker uses when a request names a transition but no length. */
const DEFAULT_TRANSITION_SECONDS = 0.5;
/** Enough to find the place in the file without printing a whole script. */
const MAX_LISTED_WORDS = 10;
/** Stage directions such as [whispers] or <break/> are not spoken. */
const UNSPOKEN_PATTERN = /\[[^\]]*\]|<[^<>]*>/g;

function toFileVerdict(
  checks: OutputFileCheck[],
  isBroken: boolean,
): OutputFileVerdict {
  return {
    checks,
    isBroken,
    state: checks.some((check) => check.passed === false)
      ? 'failed'
      : checks.some((check) => check.passed === null)
        ? 'unavailable'
        : 'passed',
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

function shapeCheck(
  { height, width }: Pick<VideoQaReport, 'height' | 'width'>,
  requested: RequestedFile | undefined,
): OutputFileCheck | undefined {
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

function durationCheck(
  { durationSeconds }: Pick<VideoQaReport, 'durationSeconds'>,
  requested: RequestedFile | undefined,
): OutputFileCheck | undefined {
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
  requested: RequestedFile | undefined,
): OutputFileVerdict {
  // A file that is no picture is still listed as one, without a size.
  const hasPicture = Boolean(report.width && report.height);
  const isBlank = isBlankPicture(detectLog);
  const shape = shapeCheck(report, requested);
  return toFileVerdict(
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
  );
}

export function buildVoiceVerdict(
  report: VideoQaReport,
  isDecoded: boolean,
): OutputFileVerdict {
  const hasSound = hasSoundTrack(report);
  const isSilent = isSilentReport(report);
  return toFileVerdict(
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
    ],
    !hasSound || isSilent,
  );
}

/**
 * Adds how far the speech is from its script. `transcript` is what was heard,
 * or null when nothing was transcribed. A script in a language the comparison
 * cannot split into words is left unmeasured rather than failed.
 */
export function withSpokenWords(
  verdict: OutputFileVerdict,
  speech: { script: string; transcript: string | null },
): OutputFileVerdict {
  const { check, isMissingWords } = wordsCheck(speech);
  return toFileVerdict(
    [...verdict.checks, check],
    verdict.isBroken || isMissingWords,
  );
}

export function hasAudibleSound(report: VideoQaReport): boolean {
  return hasSoundTrack(report) && !isSilentReport(report);
}

export function hasSoundTrack(report: VideoQaReport): boolean {
  return report.streams.some((stream) => stream.codecType === 'audio');
}

export function isSilentReport(report: VideoQaReport): boolean {
  return isWholeLength(
    report.signalAnalysis?.silenceSegments ?? [],
    report.durationSeconds,
  );
}

/** The clip checks of the generation receipt, plus the shape and length asked for. */
export function buildClipVerdict(
  checks: readonly OutputFileCheck[],
  report: VideoQaReport,
  requested: RequestedFile | undefined,
): OutputFileVerdict {
  return toFileVerdict(
    [
      ...checks,
      ...[
        shapeCheck(report, requested),
        durationCheck(report, requested),
      ].filter((check) => check !== undefined),
    ],
    !report.streams.some((stream) => stream.codecType === 'video') ||
      isWholeLength(report.blackSegments, report.durationSeconds) ||
      isWholeLength(report.freezeSegments, report.durationSeconds),
  );
}

/**
 * How long neighbouring clips overlap in a joined video, or null when the join
 * moves the cuts (beat sync, ease to hold) and no clip has a known place. With
 * music the worker joins with plain cuts.
 */
export function shotOverlapSeconds(
  settings: IVideoMergeSettings,
): number | null {
  if (settings.isBeatSyncEnabled || settings.easeToHold) return null;
  const transition = settings.transition ?? VideoTransition.NONE;
  if (settings.music || transition === VideoTransition.NONE) return 0;
  return settings.transitionDuration || DEFAULT_TRANSITION_SECONDS;
}

/** What only a video made of several clips can miss. */
export function buildFinishedVideoVerdict(
  verdict: OutputFileVerdict,
  report: VideoQaReport,
  {
    isMuted,
    isMusicAdded,
    shots,
  }: {
    /** The sound of the clips was left out on request; music stays. */
    isMuted: boolean;
    isMusicAdded: boolean;
    shots?: { hasSourceSound: boolean; similarities: Array<number | null> };
  },
): OutputFileVerdict {
  const missing = (shots?.similarities ?? []).flatMap((similarity, index) =>
    similarity !== null && similarity < SHOT_MIN_SIMILARITY ? [index + 1] : [],
  );
  const isCompared = shots?.similarities.some((value) => value !== null);
  const hasClipSound = shots?.hasSourceSound === true;
  const isSoundExpected = isMusicAdded || (hasClipSound && !isMuted);
  const hasSound = hasAudibleSound(report);
  const checks: OutputFileCheck[] = [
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
  ];
  return toFileVerdict(
    [...verdict.checks, ...checks],
    verdict.isBroken || checks.some((check) => !check.passed),
  );
}

function openCheck(passed: boolean): OutputFileCheck {
  return {
    code: 'decode',
    message: passed ? 'The file opens.' : 'The file does not open cleanly.',
    passed,
  };
}

function wordList(label: string, words: readonly string[]): string {
  if (words.length === 0) return '';
  const rest = words.length - MAX_LISTED_WORDS;
  return `${label}: ${words.slice(0, MAX_LISTED_WORDS).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}.`;
}

function wordsCheck({
  script,
  transcript,
}: {
  script: string;
  transcript: string | null;
}): { check: OutputFileCheck; isMissingWords: boolean } {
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
        ? 'The speech follows its script.'
        : [
            `The speech differs from its script of ${diff.expectedWordCount} words.`,
            wordList('Missing', diff.removed),
            wordList(
              'Changed',
              diff.changed.map(
                ({ actual, expected }) => `${expected} to ${actual}`,
              ),
            ),
            wordList('Added', diff.added),
          ]
            .filter(Boolean)
            .join(' '),
      passed,
      score: Math.round(diff.wordErrorRate * 1000) / 1000,
      threshold: AD_DIALOGUE_MAX_WORD_ERROR_RATE,
    },
    isMissingWords:
      diff.removed.length / diff.expectedWordCount >
      AD_DIALOGUE_MAX_WORD_ERROR_RATE,
  };
}
