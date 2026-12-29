import { describe, expect, it } from 'vitest';
import { getLimitPercentUsed } from '@/features/agents/limit-share.helper';

describe('getLimitPercentUsed', () => {
  it('gives the whole-number share of the limit', () => {
    expect(getLimitPercentUsed(12, 50)).toBe(24);
    expect(getLimitPercentUsed(0, 10)).toBe(0);
  });

  it('never goes past a full limit', () => {
    expect(getLimitPercentUsed(75, 50)).toBe(100);
  });

  it('shows nothing used when there is no limit', () => {
    expect(getLimitPercentUsed(12, 0)).toBe(0);
  });
});
