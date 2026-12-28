import { OutlierBaselineSnapshotSerializer } from '@serializers/server/social/outlier-baseline-snapshot.serializer';
import { OutlierConfigurationSerializer } from '@serializers/server/social/outlier-configuration.serializer';
import { OutlierLibraryPostSerializer } from '@serializers/server/social/outlier-library-post.serializer';
import { OutlierPostPerformanceSerializer } from '@serializers/server/social/outlier-post-performance.serializer';
import { describe, expect, it } from 'vitest';

type Document = { data: { attributes: Record<string, unknown> } };
describe('outlier serializer boundary', () => {
  it('exposes null ratios and provenance without raw provider payload', () => {
    const result = OutlierPostPerformanceSerializer.serialize({
      id: 'p',
      outlierRatio: null,
      outlierTier: null,
      views: null,
      baselineSnapshotId: 's',
      eligibility: 'excluded',
      exclusionReasons: ['invalid_views'],
      isPinnedUnknown: true,
      isPromotedUnknown: true,
      raw: { token: 'private' },
      credential: { accessToken: 'private' },
    }) as Document;
    expect(result.data.attributes).toMatchObject({
      outlierRatio: null,
      outlierTier: null,
      views: null,
      baselineSnapshotId: 's',
      eligibility: 'excluded',
      exclusionReasons: ['invalid_views'],
      isPinnedUnknown: true,
      isPromotedUnknown: true,
    });
    expect(result.data.attributes).not.toHaveProperty('raw');
    expect(result.data.attributes).not.toHaveProperty('credential');
  });
  it('exposes denormalized snapshot ranking fields', () => {
    const result = OutlierPostPerformanceSerializer.serialize({
      id: 'p',
      outlierRatio: 10,
      medianViews: 30000,
      sampleSize: 20,
      windowSize: 20,
      snapshotStatus: 'ready',
      snapshotComputedAt: '2026-09-17T00:00:00.000Z',
    }) as Document;
    expect(result.data.attributes).toMatchObject({
      outlierRatio: 10,
      medianViews: 30000,
      sampleSize: 20,
      snapshotStatus: 'ready',
    });
  });
  it('exposes historical options but not persistence hashes', () => {
    const result = OutlierBaselineSnapshotSerializer.serialize({
      id: 's',
      medianViews: null,
      windowSize: 20,
      maturityMs: 172800000,
      contributorIds: [],
      exclusions: [],
      unknownEligibility: [],
      inputFingerprint: 'private',
      idempotencyKey: 'private',
    }) as Document;
    expect(result.data.attributes).toMatchObject({
      medianViews: null,
      windowSize: 20,
      contributorIds: [],
    });
    expect(result.data.attributes).not.toHaveProperty('inputFingerprint');
    expect(result.data.attributes).not.toHaveProperty('idempotencyKey');
  });
  it('exposes resolved configuration', () => {
    const result = OutlierConfigurationSerializer.serialize({
      id: 'c',
      windowSize: 10,
      minimumSampleSize: 5,
      maturityHoursByPlatform: { twitter: 0 },
    }) as Document;
    expect(result.data.attributes).toMatchObject({
      windowSize: 10,
      minimumSampleSize: 5,
      maturityHoursByPlatform: { twitter: 0 },
    });
  });
});

describe('outlier library serializer', () => {
  it('serializes a listed post with its creator and nothing else', () => {
    const breakdown = {
      analysedAt: '2026-11-28T00:00:00.000Z',
      format: null,
      guess: null,
      seen: null,
      status: 'not_analysed',
    };
    const result = OutlierLibraryPostSerializer.serialize({
      breakdown,
      captionExcerpt: 'a caption',
      comments: 3,
      countsReadAt: '2026-11-28T00:00:00.000Z',
      creator: {
        displayName: 'Creator',
        followersCount: 1000,
        handle: 'creator',
        id: 'c',
      },
      externalId: 'abc',
      format: 'video',
      hashtags: ['a'],
      id: 'p',
      likes: 10,
      medianViews: 1000,
      matchedNiche: 'ai',
      nicheMatch: 'post',
      outlierRatio: 12,
      outlierTier: 'breakout',
      platform: 'tiktok',
      publishedAt: '2026-11-20T00:00:00.000Z',
      sampleSize: 20,
      soundId: null,
      url: 'https://www.tiktok.com/@creator/video/abc',
      views: 12000,
      videoFile: 'private',
    }) as Document;
    expect(result.data.attributes).toMatchObject({
      breakdown,
      creator: { handle: 'creator' },
      matchedNiche: 'ai',
      nicheMatch: 'post',
      outlierRatio: 12,
      outlierTier: 'breakout',
      views: 12000,
    });
    expect(result.data.attributes).not.toHaveProperty('videoFile');
  });
});
