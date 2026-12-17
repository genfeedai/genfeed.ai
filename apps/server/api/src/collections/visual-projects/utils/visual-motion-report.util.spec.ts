import {
  describeMotionIssues,
  isResultForJob,
  visualMotionReportSchema,
} from '@api/collections/visual-projects/utils/visual-motion-report.util';
import {
  VISUAL_CODE_LIMITS,
  VISUAL_CODE_RENDERER_VERSION,
} from '@genfeedai/contracts/constants';
import type {
  IVisualMotionReport,
  IVisualSandboxResult,
} from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

const piece = (seconds: number) => ({
  width: 1920,
  height: 1080,
  fps: 30 as const,
  durationFrames: seconds * 30,
});
const report = (...spans: [number, number][]): IVisualMotionReport => ({
  stillSpans: spans.map(([startFrame, endFrame]) => ({ startFrame, endFrame })),
  cuts: [],
});
const video = [{ format: 'mp4' as const }];

describe('describeMotionIssues', () => {
  // Spans measured by the renderer on the fixtures in scripts/visual-code/motion-fixtures.mjs.
  it('names the time range of a piece that freezes after its entrance', () => {
    expect(describeMotionIssues(report([20, 299]), piece(10), video)).toEqual([
      'Nothing moves from 0.7s to the end at 10.0s. The final hold may last 4.0s here: keep the piece moving for longer.',
    ]);
  });

  it('names the time range of a piece that freezes in the middle', () => {
    const issues = describeMotionIssues(report([54, 210]), piece(10), video);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain('Nothing moves from 1.8s to 7.0s');
  });

  it('accepts an end card that holds on purpose', () => {
    expect(describeMotionIssues(report([208, 299]), piece(10), video)).toEqual(
      [],
    );
  });

  it('accepts reading time after text lands', () => {
    // 2.0s to 5.0s: exactly the three seconds a middle hold may last.
    expect(describeMotionIssues(report([60, 149]), piece(10), video)).toEqual(
      [],
    );
    expect(
      describeMotionIssues(report([60, 150]), piece(10), video),
    ).toHaveLength(1);
  });

  it('is stricter about an opening that does not move', () => {
    expect(describeMotionIssues(report([0, 59]), piece(10), video)).toEqual([]);
    expect(describeMotionIssues(report([0, 65]), piece(10), video)).toEqual([
      expect.stringContaining('Nothing moves from 0.0s to 2.2s'),
    ]);
  });

  it('rejects a run of still cards whose holds are each short enough', () => {
    const slides = report([2, 58], [62, 118], [122, 178], [182, 238]);
    expect(describeMotionIssues(slides, piece(8), video)).toEqual([
      expect.stringContaining('95% of the piece'),
    ]);
  });

  it('lets a short piece settle for most of its length', () => {
    expect(describeMotionIssues(report([15, 89]), piece(3), video)).toEqual([]);
  });

  it('never judges a visual that only ships stills', () => {
    const frozen = report([0, 299]);
    expect(
      describeMotionIssues(frozen, piece(10), [
        { format: 'png', frame: 0 },
        { format: 'jpeg', frame: 12 },
      ]),
    ).toEqual([]);
    expect(
      describeMotionIssues(frozen, piece(10), [
        { format: 'png', frame: 0 },
        ...video,
      ]),
    ).toHaveLength(1);
  });

  it('reports at most three ranges', () => {
    const spans = report([0, 99], [100, 199], [200, 299], [300, 399]);
    expect(describeMotionIssues(spans, piece(30), video)).toHaveLength(3);
  });
});

describe('visualMotionReportSchema', () => {
  it.each([
    ['an unknown key', { stillSpans: [], cuts: [], note: 'approved' }],
    [
      'an unknown span key',
      { stillSpans: [{ startFrame: 0, endFrame: 9, note: 'x' }], cuts: [] },
    ],
    ['a fractional frame', { stillSpans: [], cuts: [1.5] }],
    ['a negative frame', { stillSpans: [], cuts: [-1] }],
    ['a frame past the limit', { stillSpans: [], cuts: [900] }],
    ['text for a frame', { stillSpans: [], cuts: ['12'] }],
    [
      'too many spans',
      {
        stillSpans: Array.from(
          { length: VISUAL_CODE_LIMITS.stillSpans + 1 },
          (_, index) => ({ startFrame: index * 2, endFrame: index * 2 + 1 }),
        ),
        cuts: [],
      },
    ],
    [
      'too many cuts',
      {
        stillSpans: [],
        cuts: Array.from(
          { length: VISUAL_CODE_LIMITS.motionCuts + 1 },
          (_, index) => index + 1,
        ),
      },
    ],
    ['a missing list', { stillSpans: [] }],
  ])('refuses %s', (_label, value) => {
    expect(visualMotionReportSchema.safeParse(value).success).toBe(false);
  });
});

describe('isResultForJob', () => {
  const settings = piece(1);
  const result = (
    frames: (number | undefined)[],
    motion?: IVisualMotionReport,
    diagnostics: string[] = [],
  ): IVisualSandboxResult => ({
    rendererVersion: VISUAL_CODE_RENDERER_VERSION,
    media: frames.map((frame) => ({
      format: 'png',
      width: 1920,
      height: 1080,
      frame,
      bytes: '',
    })),
    diagnostics,
    ...(motion ? { motion } : {}),
  });
  const preview = { mode: 'preview' as const, settings };

  it('accepts a preview from the first frame to the last with its report', () => {
    expect(
      isResultForJob(
        preview,
        result([0, 14, 15, 29], { ...report([20, 29]), cuts: [15] }),
      ),
    ).toBe(true);
    expect(isResultForJob(preview, result([], undefined, ['failed']))).toBe(
      true,
    );
  });

  it.each([
    ['no report', result([0, 29])],
    ['no first frame', result([1, 29], report())],
    ['no last frame', result([0, 28], report())],
    ['frames out of order', result([0, 20, 10, 29], report())],
    ['a repeated frame', result([0, 10, 10, 29], report())],
    ['an unnumbered frame', result([0, undefined, 29], report())],
    ['more frames than quoted', result([0, 1, 2, 3, 4, 5, 6, 7, 29], report())],
    ['a span past the end', result([0, 29], report([10, 30]))],
    ['an empty span', result([0, 29], report([10, 10]))],
    ['overlapping spans', result([0, 29], report([0, 12], [8, 20]))],
    ['a cut at frame 0', result([0, 29], { stillSpans: [], cuts: [0] })],
    ['a cut past the end', result([0, 29], { stillSpans: [], cuts: [30] })],
    ['unordered cuts', result([0, 29], { stillSpans: [], cuts: [9, 4] })],
    ['a failed render with a report', result([], report(), ['failed'])],
  ])('refuses a preview with %s', (_label, value) => {
    expect(isResultForJob(preview, value)).toBe(false);
  });

  it('refuses a movement report on an export', () => {
    const job = { mode: 'export' as const, settings };
    expect(isResultForJob(job, result([0]))).toBe(true);
    expect(isResultForJob(job, result([0], report()))).toBe(false);
  });
});
