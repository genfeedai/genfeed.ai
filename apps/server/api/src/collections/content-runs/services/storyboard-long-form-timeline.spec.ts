import {
  buildLongFormCaptions,
  buildLongFormTimeline,
  coverFacelessTimeline,
  LONG_FORM_J_CUT_LEAD_SECONDS,
  type LongFormTimeline,
} from '@api/collections/content-runs/services/storyboard-long-form-timeline';
import type { StoryboardARollChunk } from '@genfeedai/contracts/api-types/contracts/storyboard-a-roll.contract';
import type {
  StoryboardCutaway,
  StoryboardPlan,
} from '@genfeedai/contracts/api-types/contracts/storyboard-plan.contract';
import { describe, expect, it } from 'vitest';

// Ten sentences of 99 characters plus spaces: 999 characters per segment.
const SENTENCE = `${'word '.repeat(19)}end.`;
const NARRATION = Array.from({ length: 10 }, () => SENTENCE).join(' ');

function cutaway(overrides: Partial<StoryboardCutaway>): StoryboardCutaway {
  return {
    id: 'cutaway-1',
    kind: 'still',
    brief: 'Chart',
    startSeconds: 0,
    durationSeconds: 5,
    ...overrides,
  };
}

function plan(cutaways: StoryboardCutaway[][]): StoryboardPlan {
  return {
    videoModelKey: null,
    title: 'Pricing',
    logline: '',
    format: '16:9',
    runtimeBudgetSeconds: null,
    styleReferenceAssetIds: [],
    cast: [],
    shots: [],
    longForm: {
      runtimeBudgetSeconds: 600,
      segments: cutaways.map((items, index) => ({
        id: `segment-${index + 1}`,
        ordinal: index + 1,
        narration: NARRATION,
        // Drafted at 12 characters per second.
        estimatedSeconds: 84,
        cutaways: items,
      })),
    },
  };
}

function chunk(
  ordinal: number,
  segmentId: string,
  durationSeconds: number,
): StoryboardARollChunk {
  return {
    id: `0000000${ordinal}-0000-4000-8000-000000000000`,
    ordinal,
    pieces: [{ segmentId, start: 0, end: NARRATION.length }],
    text: NARRATION,
    fingerprint: 'a'.repeat(64),
    estimatedSeconds: 84,
    durationSeconds,
    state: 'ready',
    assetId: `asset-${ordinal}`,
    actorUserId: 'user-1',
    credits: 0,
    billingMode: 'byok',
    createdAt: '2026-10-26T12:00:00.000Z',
    updatedAt: '2026-10-26T12:00:00.000Z',
  };
}

describe('buildLongFormTimeline', () => {
  it('plays presenter renders back to back at their measured length', () => {
    const timeline = buildLongFormTimeline(plan([[], []]), [
      chunk(1, 'segment-1', 100),
      chunk(2, 'segment-2', 90),
    ]);

    expect(timeline.totalSeconds).toBe(190);
    expect(timeline.aRoll).toEqual([
      {
        chunkId: '00000001-0000-4000-8000-000000000000',
        assetId: 'asset-1',
        startSeconds: 0,
        durationSeconds: 100,
      },
      {
        chunkId: '00000002-0000-4000-8000-000000000000',
        assetId: 'asset-2',
        startSeconds: 100,
        durationSeconds: 90,
      },
    ]);
    expect(timeline.uncoveredJoins).toEqual([100]);
  });

  it('scales cutaways to the measured speech and cuts just after a line starts', () => {
    // The second sentence starts at character 100 of 999: 10.01 s into a
    // 100 s render.
    const timeline = buildLongFormTimeline(
      plan([[cutaway({ startSeconds: 8.2, durationSeconds: 12 })]]),
      [chunk(1, 'segment-1', 100)],
    );

    const [placed] = timeline.cutaways;
    expect(placed?.startSeconds).toBeCloseTo(
      (100 * 100) / 999 + LONG_FORM_J_CUT_LEAD_SECONDS,
    );
    // The drafted end scales to 24.05 s, more than a second from any
    // sentence start, so it stays where the speech puts it.
    expect(
      (placed?.startSeconds ?? 0) + (placed?.durationSeconds ?? 0),
    ).toBeCloseTo((8.2 + 12) * (100 / 84));
  });

  it('stretches a nearby cutaway to hide a presenter join', () => {
    const timeline = buildLongFormTimeline(
      plan([[cutaway({ startSeconds: 76, durationSeconds: 6 })], []]),
      [chunk(1, 'segment-1', 84), chunk(2, 'segment-2', 84)],
    );

    expect(timeline.uncoveredJoins).toEqual([]);
    const [cover] = timeline.cutaways;
    expect(cover?.isJoinCover).toBe(true);
    expect(cover?.startSeconds).toBeLessThanOrEqual(83.5);
    expect(
      (cover?.startSeconds ?? 0) + (cover?.durationSeconds ?? 0),
    ).toBeGreaterThanOrEqual(84.5);
  });

  it('never overlaps two cutaways', () => {
    const timeline = buildLongFormTimeline(
      plan([
        [
          cutaway({ id: 'a', startSeconds: 2, durationSeconds: 20 }),
          cutaway({ id: 'b', startSeconds: 15, durationSeconds: 20 }),
        ],
      ]),
      [chunk(1, 'segment-1', 84)],
    );

    const [first, second] = timeline.cutaways;
    expect(second?.startSeconds).toBeGreaterThanOrEqual(
      (first?.startSeconds ?? 0) + (first?.durationSeconds ?? 0) - 0.001,
    );
  });
});

describe('buildLongFormCaptions', () => {
  it('cues each sentence at the measured rate of its render', () => {
    const captions = buildLongFormCaptions(
      [chunk(1, 'segment-1', 100), chunk(2, 'segment-2', 50)],
      120,
    );

    // Ten one-cue sentences per render.
    expect(captions).toHaveLength(20);
    expect(captions[0]).toMatchObject({ text: SENTENCE, startSeconds: 0 });
    expect(captions[0]?.durationSeconds).toBeCloseTo(10, 1);
    expect(captions[10]).toMatchObject({ startSeconds: 100 });
    expect(captions[10]?.durationSeconds).toBeCloseTo(5, 1);
    const last = captions.at(-1);
    expect((last?.startSeconds ?? 0) + (last?.durationSeconds ?? 0)).toBe(150);
  });

  it('splits a long sentence at word boundaries without losing words', () => {
    const captions = buildLongFormCaptions([chunk(1, 'segment-1', 100)], 40);

    for (const caption of captions)
      expect(caption.text.length).toBeLessThanOrEqual(40);
    expect(captions.map((caption) => caption.text).join(' ')).toBe(NARRATION);
    for (let index = 1; index < captions.length; index++) {
      const before = captions[index - 1];
      expect(captions[index]?.startSeconds).toBeCloseTo(
        (before?.startSeconds ?? 0) + (before?.durationSeconds ?? 0),
        2,
      );
    }
  });
});

describe('buildLongFormCaptions with word timings', () => {
  // 200 words at 0.2 s each end at 40 s of a 100 s render.
  const timings = new Map([
    [
      chunk(1, 'segment-1', 100).id,
      Array.from({ length: 200 }, (_, index) => ({
        startSeconds: index * 0.2,
        endSeconds: index * 0.2 + 0.15,
      })),
    ],
  ]);

  it('starts each cue when its first word is spoken', () => {
    const [first, second] = buildLongFormCaptions(
      [chunk(1, 'segment-1', 100)],
      40,
      timings,
    );

    // 8 words fit in 40 characters: the second cue starts at word 8.
    expect(first?.startSeconds).toBe(0);
    expect(second?.startSeconds).toBe(1.6);
    expect(first?.durationSeconds).toBe(1.6);
  });

  it('keeps the last cue up until the speech ends', () => {
    const captions = buildLongFormCaptions(
      [chunk(1, 'segment-1', 100)],
      40,
      timings,
    );
    const last = captions.at(-1);

    expect((last?.startSeconds ?? 0) + (last?.durationSeconds ?? 0)).toBe(100);
  });

  it('falls back to the speaking rate when the words do not match the text', () => {
    const mismatched = new Map([
      [chunk(1, 'segment-1', 100).id, [{ startSeconds: 0, endSeconds: 1 }]],
    ]);

    expect(
      buildLongFormCaptions([chunk(1, 'segment-1', 100)], 40, mismatched),
    ).toEqual(buildLongFormCaptions([chunk(1, 'segment-1', 100)], 40));
  });
});

describe('coverFacelessTimeline', () => {
  function timeline(
    cutaways: [number, number][],
    totalSeconds = 30,
  ): LongFormTimeline {
    return {
      totalSeconds,
      aRoll: [],
      uncoveredJoins: [],
      cutaways: cutaways.map(([startSeconds, durationSeconds], index) => ({
        cutawayId: `cutaway-${index + 1}`,
        segmentId: 'segment-1',
        kind: 'still' as const,
        assetId: `still-${index + 1}`,
        startSeconds,
        durationSeconds,
        isJoinCover: false,
      })),
    };
  }

  it('closes the small gaps a cut after a sentence start leaves', () => {
    const { cutaways, gaps } = coverFacelessTimeline(
      timeline([
        [0.33, 14],
        [14.8, 14.5],
      ]),
    );

    expect(gaps).toEqual([]);
    // The first picture starts at zero, each one holds until the next, and
    // the last holds to the end of the speech.
    expect(cutaways.map((item) => item.startSeconds)).toEqual([0, 14.8]);
    expect(cutaways[0]?.durationSeconds).toBeCloseTo(14.8, 3);
    expect(cutaways[1]?.durationSeconds).toBeCloseTo(15.2, 3);
  });

  it('reports a stretch with no picture instead of showing nothing', () => {
    const { gaps } = coverFacelessTimeline(
      timeline([
        [0, 10],
        [18, 12],
      ]),
    );

    expect(gaps).toEqual([{ atSeconds: 10, seconds: 8 }]);
  });

  it('reports the whole video when there is no cutaway', () => {
    expect(coverFacelessTimeline(timeline([])).gaps).toEqual([
      { atSeconds: 0, seconds: 30 },
    ]);
  });

  it('reports a short narration with no cutaway too', () => {
    expect(coverFacelessTimeline(timeline([], 1)).gaps).toEqual([
      { atSeconds: 0, seconds: 1 },
    ]);
  });

  it('counts a video shorter than its slot only for as long as it runs', () => {
    const { cutaways, gaps } = coverFacelessTimeline(
      timeline([
        [0, 20],
        [20, 10],
      ]),
      new Map([['still-1', 2]]),
    );

    expect(cutaways[0]?.durationSeconds).toBe(2);
    expect(gaps).toEqual([{ atSeconds: 2, seconds: 18 }]);
  });

  it('does not hold a short video to close a small gap', () => {
    const { gaps } = coverFacelessTimeline(
      timeline([
        [0, 10],
        [11, 19],
      ]),
      new Map([['still-1', 10]]),
    );

    expect(gaps).toEqual([{ atSeconds: 10, seconds: 1 }]);
  });

  it('does not change the timeline it is given', () => {
    const input = timeline([[0.33, 29]]);
    coverFacelessTimeline(input);

    expect(input.cutaways[0]?.startSeconds).toBe(0.33);
  });
});
