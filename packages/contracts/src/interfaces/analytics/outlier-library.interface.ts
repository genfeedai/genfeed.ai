import { Platform } from '@genfeedai/contracts';

/** Platforms whose creators the outlier library tracks. */
export const OUTLIER_LIBRARY_PLATFORMS = [
  Platform.YOUTUBE,
  Platform.INSTAGRAM,
  Platform.TIKTOK,
] as const;

export type OutlierLibraryPlatform = (typeof OUTLIER_LIBRARY_PLATFORMS)[number];

/**
 * Platforms whose posts the library lists, to the app and to agents. YouTube
 * is tracked and read but joins the list once its platform policy step is
 * done (#11639).
 */
export const OUTLIER_LIBRARY_LISTED_PLATFORMS = [
  Platform.INSTAGRAM,
  Platform.TIKTOK,
] as const satisfies readonly OutlierLibraryPlatform[];

export type OutlierLibraryListedPlatform =
  (typeof OUTLIER_LIBRARY_LISTED_PLATFORMS)[number];

/** `removed` is a creator's removal request: never listed, never read again. */
export const OUTLIER_CREATOR_STATUSES = [
  'active',
  'unreadable',
  'removed',
] as const;

export type OutlierCreatorStatus = (typeof OUTLIER_CREATOR_STATUSES)[number];

export type OutlierLibraryTier = 'outlier' | 'breakout';

/** A creator to track, from a trend refresh, a niche scan or a niche seed list. */
export interface OutlierLibraryCreatorInput {
  platform: OutlierLibraryPlatform;
  externalId: string;
  handle: string;
  displayName?: string | null;
  followersCount?: number | null;
  nicheTags?: readonly string[];
}

/** One post read from a creator, before its multiple is known. */
export interface OutlierLibraryPostInput {
  externalId: string;
  url: string;
  publishedAt: Date;
  /** `null` when the platform returned no views for this post. */
  views: number | null;
  likes?: number | null;
  comments?: number | null;
  isPinned?: boolean | null;
  /** `null` is unknown, as Instagram Business Discovery returns it. */
  isPromoted?: boolean | null;
  soundId?: string | null;
  hashtags?: readonly string[];
  caption?: string | null;
  format?: string | null;
}

export interface OutlierLibraryReadResult {
  creatorId: string;
  status: 'ready' | 'insufficient_data' | 'zero_baseline';
  medianViews: number | null;
  sampleSize: number;
  /** Posts listed after this read. */
  listedCount: number;
}

export interface OutlierLibraryListQuery {
  /** A platform that is not listed matches nothing. */
  platform?: OutlierLibraryPlatform;
  /** Matches a creator's handle or a post's caption, ignoring case. */
  search?: string;
  tier?: OutlierLibraryTier;
  limit?: number;
  offset?: number;
}

/** A listed post with its creator, as a list read returns it. */
export interface OutlierLibraryPostRecord {
  id: string;
  platform: OutlierLibraryPlatform;
  externalId: string;
  url: string;
  publishedAt: Date;
  views: number;
  likes: number | null;
  comments: number | null;
  countsReadAt: Date;
  medianViews: number;
  sampleSize: number;
  outlierRatio: number;
  outlierTier: OutlierLibraryTier;
  soundId: string | null;
  hashtags: string[];
  captionExcerpt: string | null;
  format: string | null;
  creator: {
    id: string;
    handle: string;
    displayName: string | null;
    followersCount: number | null;
  };
}

/** A listed post as the list route returns it: dates are ISO strings. */
export interface OutlierLibraryPostResponse
  extends Omit<OutlierLibraryPostRecord, 'countsReadAt' | 'publishedAt'> {
  countsReadAt: string;
  publishedAt: string;
}

export interface OutlierLibraryListParams {
  limit?: number;
  page?: number;
  platform?: OutlierLibraryPlatform;
  search?: string;
  tier?: OutlierLibraryTier;
}

/** Most creators one baseline lookup may name. */
export const OUTLIER_BASELINE_LOOKUP_MAX_HANDLES = 50;

/**
 * A creator's typical post, as the extension reads it to score the posts it
 * sees (#11888). Only creators with a ready baseline are returned.
 */
export interface OutlierCreatorBaseline {
  platform: OutlierLibraryListedPlatform;
  handle: string;
  displayName: string | null;
  /** Median views of the creator's latest matured posts. */
  medianViews: number;
  sampleSize: number;
  /** ISO time of the read the median comes from. */
  readAt: string;
}
