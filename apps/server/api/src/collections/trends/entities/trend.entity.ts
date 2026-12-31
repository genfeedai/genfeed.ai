import type { TrendSourceItem } from '@api/collections/trends/interfaces/trend.interfaces';
import { BaseEntity } from '@api/entities/base.entity';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import { type Trend } from '@genfeedai/prisma';

/**
 * Trend rows are read through here, so rows and cache entries scored before
 * the platform rule existed come out without their score.
 */
function withoutUnpermittedScores(partial: unknown): unknown {
  const trend = partial as Record<string, unknown>;
  if (areDerivedMetricsPermitted(trend?.platform as string | null)) {
    return partial;
  }
  const { engagementRate: _rate, ...metadata } = (trend.metadata ??
    {}) as Record<string, unknown>;
  return {
    ...trend,
    ...(trend.data && typeof trend.data === 'object'
      ? { data: { ...trend.data, growthRate: 0, metadata } }
      : {}),
    growthRate: 0,
    metadata,
    viralityScore: 0,
  };
}

export class TrendEntity extends BaseEntity implements Trend {
  declare readonly id: string;
  declare readonly organizationId: string | null;
  declare readonly brandId: string | null;
  declare readonly data: Trend['data'];
  declare readonly platform: string;
  declare readonly topic: string;
  declare readonly mentions: number;
  declare readonly growthRate: number;
  declare readonly viralityScore: number;
  declare readonly metadata: {
    hashtags?: string[];
    urls?: string[];
    sampleContent?: string;
    engagementRate?: number;
    reach?: number;
    impressions?: number;
    thumbnailUrl?: string;
    videoUrl?: string;
    creatorHandle?: string;
    trendType?: 'topic' | 'hashtag' | 'sound' | 'video' | 'creator';
    source?: 'apify' | 'curated' | 'grok' | 'native-api' | 'public-reference';
    sourcePreviewCache?: TrendSourceItem[];
    sourcePreviewCachedAt?: string;
    sourcePreviewState?: 'live' | 'fallback' | 'empty';
    [key: string]: unknown;
  };
  declare readonly requiresAuth: boolean;
  declare readonly expiresAt: Date;
  declare readonly isCurrent: boolean;
  declare readonly isDeleted: boolean;

  constructor(partial: unknown) {
    super(withoutUnpermittedScores(partial));
  }
}
