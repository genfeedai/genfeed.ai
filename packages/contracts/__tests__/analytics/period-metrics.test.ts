import { describe, expect, it } from 'vitest';
import {
  derivedEngagementRate,
  distinctCount,
  engagementExposure,
  lifetimeMetricValue,
  periodMetricGain,
  sumEngagement,
} from '../../src/analytics';
import {
  AnalyticsCounterCorrection,
  AnalyticsMetricAvailability,
} from '../../src/enums';

describe('periodMetricGain', () => {
  it('reports period gain from window-boundary snapshots, not summed lifetime totals', () => {
    expect(periodMetricGain({ endValue: 1200, startValue: 1000 })).toEqual({
      availability: AnalyticsMetricAvailability.OBSERVED,
      correctionKind: null,
      value: 200,
    });
  });

  it('uses the first observation as the gain for content that starts in the window', () => {
    expect(periodMetricGain({ endValue: 400, startValue: null })).toEqual({
      availability: AnalyticsMetricAvailability.OBSERVED,
      correctionKind: null,
      value: 400,
    });
  });

  it('preserves an unavailable start boundary', () => {
    expect(
      periodMetricGain({
        endValue: 400,
        startAvailability: AnalyticsMetricAvailability.UNAUTHORIZED,
        startValue: null,
      }),
    ).toEqual({
      availability: AnalyticsMetricAvailability.UNAUTHORIZED,
      correctionKind: null,
      value: null,
    });
  });

  it('does not inflate growth when a provider counter decreases', () => {
    expect(periodMetricGain({ endValue: 800, startValue: 1000 })).toEqual({
      availability: AnalyticsMetricAvailability.OBSERVED,
      correctionKind: AnalyticsCounterCorrection.CORRECTION,
      value: 0,
    });
    expect(periodMetricGain({ endValue: 0, startValue: 1000 })).toEqual({
      availability: AnalyticsMetricAvailability.OBSERVED,
      correctionKind: AnalyticsCounterCorrection.RESET,
      value: 0,
    });
  });

  it('keeps unavailable metrics distinct from zero', () => {
    expect(
      periodMetricGain({
        endAvailability: AnalyticsMetricAvailability.UNAVAILABLE,
        endValue: null,
        startValue: 10,
      }),
    ).toEqual({
      availability: AnalyticsMetricAvailability.UNAVAILABLE,
      correctionKind: null,
      value: null,
    });
  });
});

describe('lifetimeMetricValue', () => {
  it('uses the latest observed snapshot', () => {
    expect(lifetimeMetricValue(1200)).toEqual({
      availability: AnalyticsMetricAvailability.OBSERVED,
      correctionKind: null,
      value: 1200,
    });
  });
});

describe('distinctCount', () => {
  it('counts unique posts, not snapshot rows', () => {
    expect(distinctCount(['p1', 'p1', 'p2', null, 'p2'])).toBe(2);
  });
});

describe('derivedEngagementRate', () => {
  it('derives rate from period numerators and views, not averaged snapshot rates', () => {
    expect(
      derivedEngagementRate({
        comments: 10,
        likes: 20,
        saves: 5,
        shares: 5,
        views: 100,
      }),
    ).toBe(40);
  });
});

describe('engagementExposure', () => {
  it.each([
    ['X video', { impressions: 76, platform: 'TWITTER', views: 12 }, 76],
    ['X text post', { impressions: 15, platform: 'twitter', views: 0 }, 15],
    ['X without impressions', { platform: 'twitter', views: 12 }, 12],
    ['YouTube', { impressions: 900, platform: 'YOUTUBE', views: 100 }, 100],
    ['LinkedIn text', { impressions: 40, platform: 'LINKEDIN', views: 0 }, 40],
    ['unmeasured', { impressions: null, platform: null, views: 0 }, 0],
  ])('picks what a %s rate divides by', (_label, options, expected) => {
    expect(engagementExposure(options)).toBe(expected);
  });
});

describe('sumEngagement', () => {
  it('counts likes, comments, shares and saves', () => {
    expect(sumEngagement({ comments: 2, likes: 3, saves: 4, shares: 1 })).toBe(
      10,
    );
  });

  it('treats missing saves as zero', () => {
    expect(sumEngagement({ comments: 2, likes: 3, shares: 1 })).toBe(6);
  });
});
