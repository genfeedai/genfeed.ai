import { resolveRefusalLessons } from '@api/collections/harness-profiles/utils/refusal-lessons.util';
import { ReviewRejectionReason } from '@genfeedai/contracts';
import type { IHarnessAvoidFeedbackEntry } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

const NOW = Date.parse('2026-12-27T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function refusal(
  rejectionReason: ReviewRejectionReason | undefined,
  overrides: Partial<IHarnessAvoidFeedbackEntry> & { daysAgo?: number } = {},
): IHarnessAvoidFeedbackEntry {
  const { daysAgo = 1, ...entry } = overrides;
  return {
    addedAt: new Date(NOW - daysAgo * DAY_MS).toISOString(),
    content: 'Refused draft text',
    isAutoAdded: true,
    rejectionReason,
    source: `turbo_run_item:${daysAgo}`,
    ...entry,
  };
}

describe('resolveRefusalLessons', () => {
  it('does not change the voice because of one refusal', () => {
    expect(
      resolveRefusalLessons([refusal(ReviewRejectionReason.OFF_VOICE)], NOW),
    ).toEqual({ refusalCount: 0, styleDirectives: [], visualDirections: [] });
  });

  it('asks for a closer voice once the same reason was given twice', () => {
    const lessons = resolveRefusalLessons(
      [
        refusal(ReviewRejectionReason.OFF_VOICE),
        refusal(ReviewRejectionReason.OFF_VOICE, { daysAgo: 2 }),
      ],
      NOW,
    );

    expect(lessons.refusalCount).toBe(2);
    expect(lessons.styleDirectives).toEqual([
      '2 recent drafts were refused because they did not sound like the brand. Follow the voice and the good examples more closely.',
    ]);
  });

  it('never quotes a draft that was refused for its voice', () => {
    const lessons = resolveRefusalLessons(
      [1, 2, 3].map((daysAgo) =>
        refusal(ReviewRejectionReason.OFF_VOICE, { daysAgo }),
      ),
      NOW,
    );

    expect(lessons.styleDirectives.join(' ')).not.toContain(
      'Refused draft text',
    );
  });

  it('forgets refusals after 45 days', () => {
    expect(
      resolveRefusalLessons(
        [
          refusal(ReviewRejectionReason.WRONG_FACTS, { daysAgo: 46 }),
          refusal(ReviewRejectionReason.WRONG_FACTS, { daysAgo: 60 }),
        ],
        NOW,
      ).refusalCount,
    ).toBe(0);
  });

  it('names a refused idea after one refusal, by its first line only', () => {
    const { styleDirectives } = resolveRefusalLessons(
      [
        refusal(ReviewRejectionReason.WEAK_IDEA, {
          content: '<h1>Ten tips for Monday</h1><p>The whole body</p>',
        }),
      ],
      NOW,
    );

    expect(styleDirectives).toEqual([
      'Do not pitch these refused ideas again unless the request asks for them: "Ten tips for Monday".',
    ]);
  });

  it('quotes at most the three newest ideas', () => {
    const { styleDirectives } = resolveRefusalLessons(
      [5, 1, 4, 2, 3].map((daysAgo) =>
        refusal(ReviewRejectionReason.WEAK_IDEA, {
          content: `Idea ${daysAgo}`,
          daysAgo,
        }),
      ),
      NOW,
    );

    expect(styleDirectives.at(-1)).toContain('"Idea 1", "Idea 2", "Idea 3".');
    expect(styleDirectives.at(-1)).not.toContain('Idea 4');
  });

  it('passes on what the reviewer wrote, below the brand rules', () => {
    const { refusalCount, styleDirectives } = resolveRefusalLessons(
      [refusal(ReviewRejectionReason.OTHER, { reason: 'Too long' })],
      NOW,
    );

    expect(refusalCount).toBe(1);
    expect(styleDirectives[0]).toContain('"Too long"');
    expect(styleDirectives[0]).toContain('every other brand rule comes first');
  });

  it('keeps a weak visual out of the text and in the art direction', () => {
    const lessons = resolveRefusalLessons(
      [
        refusal(ReviewRejectionReason.WEAK_VISUAL),
        refusal(ReviewRejectionReason.WEAK_VISUAL, { daysAgo: 2 }),
      ],
      NOW,
    );

    expect(lessons.styleDirectives).toEqual([]);
    expect(lessons.visualDirections).toHaveLength(1);
  });

  it('ignores feedback without a picked reason', () => {
    expect(
      resolveRefusalLessons([refusal(undefined, { reason: 'old' })], NOW)
        .refusalCount,
    ).toBe(0);
    expect(resolveRefusalLessons(undefined, NOW).refusalCount).toBe(0);
  });
});
