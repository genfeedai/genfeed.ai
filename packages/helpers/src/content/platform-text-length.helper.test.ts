import { describe, expect, it } from 'vitest';
import {
  describePlatformTextLimit,
  getPlatformTextLimit,
} from './platform-text-length.helper';

describe('platform text length', () => {
  it('gives a stand-alone post the ceiling and a thread post the standard length', () => {
    expect(getPlatformTextLimit('twitter')).toBe(25_000);
    expect(getPlatformTextLimit('twitter', true)).toBe(280);
    expect(getPlatformTextLimit('bluesky')).toBe(300);
    expect(getPlatformTextLimit('not-a-platform')).toBeUndefined();
  });

  it('asks a stand-alone X post for no number', () => {
    expect(describePlatformTextLimit('twitter')).not.toMatch(/\d/);
  });

  it('describes a named X limit with its weighting rules', () => {
    expect(describePlatformTextLimit('twitter', 280)).toContain(
      '280 characters max',
    );
    expect(describePlatformTextLimit('twitter', 280)).toContain(
      'link counts 23',
    );
    expect(describePlatformTextLimit('linkedin')).toBe('3000 characters max');
    expect(describePlatformTextLimit('not-a-platform')).toBeUndefined();
    expect(describePlatformTextLimit('linkedin', 1200)).toBe(
      '1200 characters max',
    );
  });
});
