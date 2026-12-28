import { describe, expect, it } from 'vitest';
import { isRuleForPlatform } from '../src/platforms/rule-platforms';

describe('isRuleForPlatform', () => {
  it.each([
    ['twitter', 'x'],
    ['twitter', 'TWITTER'],
    ['instagram', 'reels'],
    ['youtube', 'shorts'],
    ['linkedin', 'linkedin/posts'],
    ['threads', 'threads'],
  ])('counts a %s rule for %s content', (rule, platform) => {
    expect(isRuleForPlatform([rule], platform)).toBe(true);
  });

  it('leaves out other platforms and content without one', () => {
    expect(isRuleForPlatform(['linkedin', 'twitter'], 'tiktok')).toBe(false);
    expect(isRuleForPlatform(['linkedin'], undefined)).toBe(false);
    expect(isRuleForPlatform([], 'linkedin')).toBe(false);
  });
});
