import { describe, expect, it } from 'vitest';
import { OUTLIER_BASELINE_EXCLUSION_REASONS } from './outlier-baseline.interface';

describe('outlier baseline exclusion reasons', () => {
  it('registers replies as excluded from every baseline', () => {
    expect(OUTLIER_BASELINE_EXCLUSION_REASONS).toContain('reply');
  });

  it('lists each reason once', () => {
    expect(new Set(OUTLIER_BASELINE_EXCLUSION_REASONS).size).toBe(
      OUTLIER_BASELINE_EXCLUSION_REASONS.length,
    );
  });
});
