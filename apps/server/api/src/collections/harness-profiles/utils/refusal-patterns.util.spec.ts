import { findRefusalPattern } from '@api/collections/harness-profiles/utils/refusal-patterns.util';
import { ReviewRejectionReason } from '@genfeedai/contracts';
import type { IHarnessAvoidFeedbackEntry } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

const NOW = Date.parse('2026-10-20T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function refusal(
  id: string,
  daysAgo: number,
  rejectionReason: ReviewRejectionReason = ReviewRejectionReason.OFF_VOICE,
  reason?: string,
): IHarnessAvoidFeedbackEntry {
  return {
    addedAt: new Date(NOW - daysAgo * DAY).toISOString(),
    content: `Draft ${id}`,
    isAutoAdded: true,
    reason,
    rejectionReason,
    source: `turbo_run_item:${id}`,
  };
}

const find = (entries: IHarnessAvoidFeedbackEntry[], handled: string[] = []) =>
  findRefusalPattern(entries, handled, NOW);

describe('findRefusalPattern', () => {
  it('needs three refusals for the same reason', () => {
    const two = [refusal('1', 1), refusal('2', 2)];
    expect(find(two)).toBeNull();
    expect(
      find([...two, refusal('3', 3, ReviewRejectionReason.WEAK_IDEA)]),
    ).toBeNull();
    expect(find([...two, refusal('3', 3)])).toMatchObject({
      entries: [
        { source: 'turbo_run_item:1' },
        { source: 'turbo_run_item:2' },
        { source: 'turbo_run_item:3' },
      ],
      rejectionReason: 'off_voice',
    });
  });

  it('counts only refusals inside the 45-day window', () => {
    const recent = [refusal('1', 1), refusal('2', 2)];
    expect(find([...recent, refusal('3', 46)])).toBeNull();
    expect(find([...recent, refusal('3', 44)])).not.toBeNull();
  });

  it('leaves out refusals a suggestion already answered', () => {
    const entries = [refusal('1', 1), refusal('2', 2), refusal('3', 3)];
    expect(find(entries, ['turbo_run_item:1'])).toBeNull();
  });

  it('counts "other" only with a note, and never picture refusals', () => {
    const other = ReviewRejectionReason.OTHER;
    expect(
      find([
        refusal('1', 1, other, 'Too long'),
        refusal('2', 2, other, 'Too long'),
        refusal('3', 3, other),
      ]),
    ).toBeNull();
    expect(
      find(
        ['1', '2', '3'].map((id) =>
          refusal(id, 1, ReviewRejectionReason.WEAK_VISUAL),
        ),
      ),
    ).toBeNull();
  });
});
