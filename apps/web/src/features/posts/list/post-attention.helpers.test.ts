import { TargetExecutionState } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import { needsPostAttention } from './post-attention.helpers';

describe('needsPostAttention', () => {
  it('shows a stopped target but leaves an intentional pause in the list', () => {
    const post = {
      status: 'draft',
      targetExecutionState: TargetExecutionState.PAUSED,
    };
    expect(needsPostAttention(post)).toBe(false);
    expect(
      needsPostAttention({
        ...post,
        targetError: { code: 'schedule_approval_refused' },
      }),
    ).toBe(true);
    expect(
      needsPostAttention({
        ...post,
        targetError: { code: 'media_conversion_failed' },
      }),
    ).toBe(true);
  });

  it.each([
    ['failed', true],
    ['FAILED', true],
    ['scheduled', false],
    ['cancelled', false],
    ['draft', false],
    ['published', false],
    [undefined, false],
    [null, false],
  ])('for status %s returns %s', (status, expected) => {
    expect(needsPostAttention({ status })).toBe(expected);
  });
});
