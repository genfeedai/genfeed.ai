import { describe, expect, it } from 'vitest';
import { extractTrendsPlatform } from './extract-trends-platform';

describe('extractTrendsPlatform', () => {
  it.each([
    ['trends-tiktok-1766150000000', 'tiktok'],
    ['trends-all-1766150000000', 'all'],
    ['trends-google-trends-1766150000000', 'google-trends'],
    ['trends-tiktok', null],
    ['trends-', null],
    ['batch-summary-1', null],
    [undefined, null],
  ])('reads %s as %s', (id, platform) => {
    expect(extractTrendsPlatform(id)).toBe(platform);
  });
});
