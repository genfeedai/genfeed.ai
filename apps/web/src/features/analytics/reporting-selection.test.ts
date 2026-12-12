import { describe, expect, it } from 'vitest';
import {
  analyticsDestinationKey,
  buildAnalyticsPerformanceQuery,
  isAnalyticsReportingSelectionValid,
} from './reporting-selection';

describe('reporting selection', () => {
  const selection = {
    startDate: '2026-01-02',
    endDate: '2026-01-04',
    platform: 'twitter',
    credentialId: 'caccount000000000000000001',
  };
  it('retains the complete selection in both directions', () => {
    expect(isAnalyticsReportingSelectionValid(selection)).toBe(true);
    expect(
      Object.fromEntries(
        new URLSearchParams(buildAnalyticsPerformanceQuery(selection)),
      ),
    ).toEqual(selection);
  });
  it.each([
    { ...selection, credentialId: 'not/an/id' },
    { ...selection, platform: 'unknown-network' },
  ])(
    'rejects invalid URL selections without silently broadening them',
    (value) => {
      expect(isAnalyticsReportingSelectionValid(value)).toBe(false);
      expect(buildAnalyticsPerformanceQuery(value)).toContain(
        value.platform === 'unknown-network'
          ? 'unknown-network'
          : 'not%2Fan%2Fid',
      );
    },
  );
  it('keeps destinations on the same network distinct', () => {
    expect(
      analyticsDestinationKey({
        postId: 'original',
        platform: 'twitter',
        credentialId: 'one',
      }),
    ).not.toBe(
      analyticsDestinationKey({
        postId: 'original',
        platform: 'twitter',
        credentialId: 'two',
      }),
    );
  });
});
