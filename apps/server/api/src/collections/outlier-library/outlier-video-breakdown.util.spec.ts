import {
  OUTLIER_ANALYSIS_MAX_CALL_USD,
  OUTLIER_ANALYSIS_MAX_TEXT_TOKENS,
} from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import {
  OUTLIER_VIDEO_INSTRUCTIONS,
  type OutlierVideoAnswer,
  outlierVideoAnswerSchema,
  readOutlierVideoAnswer,
  toOutlierVideoBreakdown,
} from '@api/collections/outlier-library/outlier-video-breakdown.util';
import { toStructuredJsonSchema } from '@api/services/integrations/llm/structured-output.util';
import { describe, expect, it } from 'vitest';

const VIDEO = {
  caption: 'Three tools I use every single day to edit faster',
  durationSeconds: 27.4,
};
const ANSWER: OutlierVideoAnswer = {
  format: 'demo',
  isReadable: true,
  opening: 'The finished edit fills the screen',
  pacing: 'A new shot about every 2 seconds',
  structure: [
    { endSeconds: 3, startSeconds: 0, what: 'Shows the result' },
    { endSeconds: 28, startSeconds: 3, what: 'Each tool in use' },
  ],
  whyItMayWork: 'The result comes before the explanation.',
};

describe('readOutlierVideoAnswer', () => {
  it('keeps what was seen apart from the guess', () => {
    expect(readOutlierVideoAnswer(ANSWER, VIDEO)).toEqual({
      format: 'demo',
      guess: 'The result comes before the explanation.',
      seen: {
        opening: 'The finished edit fills the screen',
        pacing: 'A new shot about every 2 seconds',
        structure: ANSWER.structure,
      },
    });
  });

  it.each<[string, Partial<OutlierVideoAnswer>]>([
    ['says it could not see the video', { isReadable: false }],
    ['leaves a line empty', { pacing: ' ' }],
    ['has no guess', { whyItMayWork: '' }],
    ['has no parts', { structure: [] }],
    [
      'has a part after the end of the video',
      { structure: [{ endSeconds: 45, startSeconds: 0, what: 'One shot' }] },
    ],
    [
      'has parts that overlap',
      {
        structure: [
          { endSeconds: 10, startSeconds: 0, what: 'First' },
          { endSeconds: 20, startSeconds: 5, what: 'Second' },
        ],
      },
    ],
    ['quotes the creator', { opening: 'The person says “stop scrolling”' }],
    ['names an account', { opening: 'Shows @someone on screen' }],
    ['carries a link', { pacing: 'Fast, see https://example.test' }],
    [
      'repeats the caption',
      { whyItMayWork: 'It promises tools I use every single day.' },
    ],
    ['runs far too long', { opening: 'word '.repeat(80) }],
  ])('gives nothing when the answer %s', (_, change) => {
    expect(readOutlierVideoAnswer({ ...ANSWER, ...change }, VIDEO)).toBeNull();
  });
});

describe('toOutlierVideoBreakdown', () => {
  const row = {
    analysedAt: new Date('2026-12-28T10:00:00.000Z'),
    guess: 'A guess.',
    seen: { opening: 'a', pacing: 'b', structure: [] },
    status: 'analysed',
    videoFormat: 'demo',
  };

  it('is null while the video is being watched', () => {
    expect(
      toOutlierVideoBreakdown({ ...row, analysedAt: null, status: 'claimed' }),
    ).toBeNull();
  });

  it.each([
    { status: 'not_analysed' },
    { videoFormat: 'made_up' },
    { seen: null },
  ])('says not analysed, with no text, for %o', (change) => {
    expect(toOutlierVideoBreakdown({ ...row, ...change })).toEqual({
      analysedAt: '2026-12-28T10:00:00.000Z',
      format: null,
      guess: null,
      seen: null,
      status: 'not_analysed',
    });
  });
});

describe('the most one call can cost', () => {
  it('covers 90 seconds at high resolution, the full answer and the dearest audio', () => {
    const video = 90 * 280 * 0.275;
    const audio = 90 * 32 * 0.9;
    const text = 4_000 * 0.275;
    const answer = 2_000 * 1.65;
    expect(OUTLIER_ANALYSIS_MAX_CALL_USD).toBeGreaterThanOrEqual(
      (video + audio + text + answer) / 1_000_000,
    );
  });

  it('counts every byte of text the call sends', () => {
    const sent = [
      OUTLIER_VIDEO_INSTRUCTIONS,
      JSON.stringify(toStructuredJsonSchema(outlierVideoAnswerSchema)),
      'outlier_video_breakdown The video is 90 seconds long.',
    ].join('');
    expect(Buffer.byteLength(sent)).toBeLessThan(
      OUTLIER_ANALYSIS_MAX_TEXT_TOKENS,
    );
  });
});
