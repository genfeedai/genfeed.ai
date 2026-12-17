import { VISUAL_CODE_LIMITS } from '@genfeedai/contracts/constants';
import type {
  IVisualCodeOutputRequest,
  IVisualCodeSettings,
  IVisualMotionReport,
  IVisualSandboxInput,
  IVisualSandboxResult,
  IVisualStillSpan,
} from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';
import { z } from 'zod';

/** Reading time: content may rest this long in the middle of a piece. */
const MAX_MIDDLE_HOLD_SECONDS = 3;
/** The first beat has to move sooner, or nobody sees the second. */
const MAX_OPENING_HOLD_SECONDS = 2;
/** A finished end card may hold for half the piece, within these bounds. */
const END_HOLD_SHARE = 0.5;
const MIN_END_HOLD_LIMIT_SECONDS = 2.5;
const MAX_END_HOLD_LIMIT_SECONDS = 4;
/** Many short holds add up: above this share the piece is a run of still cards. */
const MAX_STILL_SHARE = 0.75;
/** Below this much stillness in total, a piece is too short for that share to mean much. */
const MIN_JUDGED_STILL_SECONDS = 2.5;
const MAX_MOTION_ISSUES = 3;

const frameSchema = z
  .number()
  .int()
  .min(0)
  .max(VISUAL_CODE_LIMITS.maxFrames - 1);

/** The renderer's movement report; it crosses a trust boundary, so it is closed and bounded. */
export const visualMotionReportSchema = z.strictObject({
  stillSpans: z
    .array(z.strictObject({ startFrame: frameSchema, endFrame: frameSchema }))
    .max(VISUAL_CODE_LIMITS.stillSpans),
  cuts: z.array(frameSchema).max(VISUAL_CODE_LIMITS.motionCuts),
});

function isAscending(values: readonly number[]): boolean {
  return values.every((value, index) => {
    const previous = values[index - 1];
    return previous === undefined || value > previous;
  });
}

function isMotionInside(motion: IVisualMotionReport, last: number): boolean {
  return (
    motion.stillSpans.every((span, index) => {
      const previous = motion.stillSpans[index - 1];
      return (
        span.startFrame < span.endFrame &&
        span.endFrame <= last &&
        (previous === undefined || span.startFrame >= previous.endFrame)
      );
    }) &&
    isAscending(motion.cuts) &&
    motion.cuts.every((cut) => cut > 0 && cut <= last)
  );
}

/**
 * Whether a result has the shape its job must produce: a finished preview is
 * time-ordered stills from the first frame to the last with a movement report
 * inside the composition, and nothing else carries a report.
 */
export const isResultForJob = traced(
  'isResultForJob',
  (
    input: Pick<IVisualSandboxInput, 'mode' | 'settings'>,
    result: IVisualSandboxResult,
  ): boolean => {
    if (input.mode !== 'preview' || result.diagnostics.length > 0)
      return result.motion === undefined;
    const last = input.settings.durationFrames - 1;
    const frames = result.media.flatMap((still) =>
      still.format === 'png' && still.frame !== undefined ? [still.frame] : [],
    );
    return (
      result.motion !== undefined &&
      isMotionInside(result.motion, last) &&
      result.media.length <= VISUAL_CODE_LIMITS.previewFrames &&
      frames.length === result.media.length &&
      frames[0] === 0 &&
      frames.at(-1) === last &&
      isAscending(frames)
    );
  },
);

function describeSpan(
  { startFrame, endFrame }: IVisualStillSpan,
  { durationFrames, fps }: IVisualCodeSettings,
): string | null {
  const seconds = (endFrame - startFrame + 1) / fps;
  const from = (startFrame / fps).toFixed(1);
  const to = ((endFrame + 1) / fps).toFixed(1);
  if (endFrame === durationFrames - 1 && startFrame > 0) {
    const limit = Math.min(
      MAX_END_HOLD_LIMIT_SECONDS,
      Math.max(
        MIN_END_HOLD_LIMIT_SECONDS,
        (END_HOLD_SHARE * durationFrames) / fps,
      ),
    );
    return seconds > limit
      ? `Nothing moves from ${from}s to the end at ${to}s. The final hold may last ${limit.toFixed(1)}s here: keep the piece moving for longer.`
      : null;
  }
  const limit =
    startFrame === 0 ? MAX_OPENING_HOLD_SECONDS : MAX_MIDDLE_HOLD_SECONDS;
  return seconds > limit
    ? `Nothing moves from ${from}s to ${to}s except a looping background or grain, if any. Content may rest for ${limit.toFixed(1)}s there: add movement or cut the hold.`
    : null;
}

/**
 * What the measured stillness says against a piece, with time ranges a repair
 * can act on. Reading time and a settled end card pass, and a visual that only
 * ships stills is never judged on movement.
 */
export const describeMotionIssues = traced(
  'describeMotionIssues',
  (
    motion: IVisualMotionReport,
    settings: IVisualCodeSettings,
    outputs: readonly IVisualCodeOutputRequest[],
  ): string[] => {
    if (!outputs.some((output) => output.format === 'mp4')) return [];
    const stillFrames = motion.stillSpans.reduce(
      (total, span) => total + span.endFrame - span.startFrame + 1,
      0,
    );
    const issues = motion.stillSpans.flatMap(
      (span) => describeSpan(span, settings) ?? [],
    );
    const share = stillFrames / settings.durationFrames;
    if (
      issues.length === 0 &&
      share > MAX_STILL_SHARE &&
      stillFrames / settings.fps > MIN_JUDGED_STILL_SECONDS
    )
      issues.push(
        `Content stands still for ${Math.round(share * 100)}% of the piece, a run of still cards. Animate inside each shot, not only between shots.`,
      );
    return issues.slice(0, MAX_MOTION_ISSUES);
  },
);
