import { describe, expect, it } from 'vitest';
import {
  multipleBadge,
  tierVariant,
  viewsBadge,
} from './outlier-badges.helper';

describe('outlier badge thresholds', () => {
  it.each([
    [2, 'secondary'],
    [3, 'info'],
    [9.9, 'info'],
    [10, 'success'],
  ])('shows the multiple %s in %s', (value, variant) => {
    expect(multipleBadge(value)).toMatchObject({ variant });
  });

  it.each([
    [99_999, 'secondary'],
    [100_000, 'info'],
    [999_999, 'info'],
    [1_000_000, 'success'],
  ])('shows %s views in %s', (value, variant) => {
    expect(viewsBadge(value)).toMatchObject({ variant });
  });

  it('keeps zero legible and matches each tier to its multiple', () => {
    expect(viewsBadge(0).value).toBe('0');
    expect(multipleBadge(3).variant).toBe(tierVariant('outlier'));
    expect(multipleBadge(10).variant).toBe(tierVariant('breakout'));
  });
});
