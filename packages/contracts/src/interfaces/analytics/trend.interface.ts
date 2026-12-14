import type { Platform, Timeframe, TrendDirection } from '../..';

export interface ITrendPlatformMetricsConfig {
  value: string;
  label: string;
  icon: string;
  color: string;
  metrics?: {
    views: string;
    likes: string;
    comments: string;
    shares: string;
  };
}

export interface ITrend {
  platform: string;
  topic: string;
  mentions: number;
}

export interface ITrendVideoPersuasionHighlight {
  analysisNote?: string;
  id: string;
  label: string;
  score: number;
}

export interface ITrendVideo {
  id: string;
  externalId?: string;
  platform: string;
  title?: string;
  description?: string;
  creatorHandle: string;
  creatorId?: string;
  topic?: string;
  thumbnailUrl?: string;
  videoUrl?: string;
  playUrl?: string;
  /**
   * A copy of a TikTok or Instagram clip saved in Genfeed storage so it plays
   * in the app's own player. Present only after a paid user played the video
   * and until the copy expires.
   */
  playbackUrl?: string;
  playbackExpiresAtMs?: number;
  views?: number;
  viewCount?: number;
  likes?: number;
  likeCount?: number;
  comments?: number;
  commentCount?: number;
  shares?: number;
  shareCount?: number;
  duration?: number;
  durationSeconds?: number;
  engagementRate: number;
  velocity: number;
  viralScore: number;
  outlierRatio?: number | null;
  medianViews?: number | null;
  sampleSize?: number;
  publishedAt?: string;
  /** When Genfeed last saw this video in a provider refresh. */
  lastSeenAt?: string;
  hashtags?: string[];
  soundId?: string;
  soundName?: string;
  soundPlayUrl?: string;
  soundCoverUrl?: string;
  soundAuthorName?: string;
  soundDuration?: number;
  hook?: string;
  isCurrent?: boolean;
  /**
   * Top-scoring persuasion layer for this video's evaluation, if one exists
   * -- the "why it works" mechanism surfaced on the Trends leaderboard.
   * Undefined when the video has no evaluation or no persuasion scores.
   */
  persuasionHighlight?: ITrendVideoPersuasionHighlight;
}

export interface ITrendVideoPlayback {
  playbackUrl: string;
  /** ISO timestamp; the copy is deleted after it unless the video trends again. */
  playbackExpiresAt: string;
}

/** A TikTok cover copied to Genfeed storage after its signed link expired. */
export interface ITrendVideoCover {
  thumbnailUrl: string;
}

export interface ITrendAccount {
  id: string;
  platform: string;
  handle: string;
  label: string;
  followers: number;
  avgViews: number;
  avgEngagementRate: number;
  growthRate: number;
  postingCadence: string;
  contentPillar: string;
  collaborationReady?: boolean;
}

export interface ITrendHashtag {
  id: string;
  platform: string;
  hashtag: string;
  postCount: number;
  viewsMeasured?: boolean;
  postCountScope?: 'observed' | 'platform';
  growthMeasured?: boolean;
  viewCount: number;
  growthRate: number;
  viralityScore: number;
  scoreMeasured?: boolean;
  relatedHashtags: string[];
  isCurrent?: boolean;
}

export interface ITrendSound {
  id: string;
  platform: string;
  soundId: string;
  soundName: string;
  authorName?: string;
  coverUrl?: string;
  playUrl?: string;
  usageCount: number;
  usageCountScope?: 'observed';
  examples?: TrendMediaExample[];
  growthRate: number;
  viralityScore: number;
  scoreMeasured?: boolean;
  duration?: number;
  isCurrent?: boolean;
}

export interface ICompetitorAccount {
  id: string;
  label: string;
  platform:
    | Platform.INSTAGRAM
    | Platform.TIKTOK
    | Platform.YOUTUBE
    | Platform.TWITTER;
  handle: string;
  category?: string;
  notes?: string;
  followers?: number;
  avgEngagement?: number;
  postFrequency?: string;
  lastChecked?: string;
  trends?: {
    followersGrowth?: number;
    engagementTrend?: TrendDirection;
  };
}

export interface ITrendViralHookAnalysis {
  id: string;
  hook: string;
  category: string;
  effectiveness: number;
  usageCount: number;
  avgEngagementRate: number;
  topPerformers: ITrendViralHookVideo[];
  platforms: string[];
  lastTrending?: string;
}

export interface ITrendViralHookVideo {
  id: string;
  title: string;
  creator: string;
  platform: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  engagementRate: number;
  hook: string;
  publishedAt: string;
  thumbnailUrl?: string;
  videoUrl?: string;
}

export interface ITrendPreferences {
  categories?: string[];
  keywords?: string[];
  platforms?: string[];
  hashtags?: string[];
}

export interface IDiscoveryTrendFilters {
  scopeKey: string;
  relevance: 'market' | 'brand';
  timeframe: Timeframe.H24 | Timeframe.H72 | Timeframe.D7;
  platform: string;
  hashtag: string;
}

export interface IViralVideoOptions {
  relevance?: 'market' | 'brand';
  brandId?: string;
  platform?: string;
  limit?: number;
  timeframe?: '24h' | '72h' | '7d';
}

export interface ITrendingHashtagOptions extends IViralVideoOptions {}

export interface ITrendingSoundOptions extends IViralVideoOptions {}

export interface ILeaderboardOptions {
  timeframe?: '24h' | '72h' | '7d';
  limit?: number;
}

export interface ISocialPlatformMetrics {
  id: string;
  label: string;
  icon: string;
  color: string;
  bgClass: string;
  borderClass: string;
  platform: string;
  totalReach: number;
  avgEngagementRate: number;
  topContent: {
    id: string;
    title: string;
    performance: number;
  }[];
  growthRate: number;
  audienceInsights?: {
    demographics?: Record<string, number>;
    interests?: string[];
    peakHours?: string[];
  };
}

export interface TrendMediaExample {
  externalId: string;
  platform: string;
  title?: string;
  thumbnailUrl?: string;
  videoUrl?: string;
  creatorHandle: string;
}

export interface SocialMediaSource {
  contentType: string;
  mediaUrl?: string | null;
  sourceUrl?: string | null;
  thumbnailUrl?: string | null;
}
