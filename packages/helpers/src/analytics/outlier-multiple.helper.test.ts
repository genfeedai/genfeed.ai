import { describe, expect, it } from 'vitest';
import { getOutlierMultiple } from './outlier-multiple.helper';

const NOW = Date.UTC(2026, 11, 1);
const DAY = 24 * 60 * 60 * 1000;
const BASELINE = { medianViews: 100_000, sampleSize: 20 };

function score(overrides: Partial<Parameters<typeof getOutlierMultiple>[0]>) {
  return getOutlierMultiple({
    baseline: BASELINE,
    nowMs: NOW,
    publishedAtMs: NOW - 5 * DAY,
    views: 100_000,
    ...overrides,
  });
}

describe('getOutlierMultiple', () => {
  it.each([
    [50_000, 'below', 0.5],
    [100_000, 'above', 1],
    [299_000, 'above', 2.99],
    [300_000, 'outlier', 3],
    [999_000, 'outlier', 9.99],
    [1_000_000, 'breakout', 10],
    [4_200_000, 'breakout', 42],
  ])('scores %i views as %s', (views, tier, ratio) => {
    const result = score({ views });
    expect(result.state).toBe('ready');
    expect(result.tier).toBe(tier);
    expect(result.ratio).toBeCloseTo(ratio, 5);
  });

  it('leaves a post under 48 hours old unscored, as the baseline does', () => {
    expect(score({ publishedAtMs: NOW - 47 * 60 * 60 * 1000 })).toEqual({
      ratio: null,
      state: 'new',
      tier: null,
    });
    expect(score({ publishedAtMs: NOW - 48 * 60 * 60 * 1000 }).state).toBe(
      'ready',
    );
  });

  it('scores a post with no known date', () => {
    expect(score({ publishedAtMs: null }).state).toBe('ready');
  });

  it.each([
    { baseline: null },
    { baseline: { medianViews: 100_000, sampleSize: 4 } },
    { baseline: { medianViews: 0, sampleSize: 20 } },
    { views: null },
    { views: -1 },
    { views: 1.5 },
  ])('has no score for %j', (overrides) => {
    expect(score(overrides)).toEqual({
      ratio: null,
      state: 'nodata',
      tier: null,
    });
  });
});
