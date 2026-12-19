import type {
  Platform,
  PostStatus,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';

export interface PublishContentParams {
  contentId: string;
  platforms: Platform[];
  customMessage?: string;
  scheduleAt?: string;
  visibility?: PostVisibility;
}

export interface PostResponse {
  id: string;
  contentId: string;
  platform?: Platform;
  status: PostStatus;
  executionState: TargetExecutionState;
  /** Delivered as a draft the person still has to publish on the provider. */
  isProviderDraft?: boolean;
  visibility: PostVisibility;
  /** The provider's link to that draft; nobody else can open it. */
  draftUrl?: string;
  publishedUrl?: string;
  scheduledAt?: string;
  publishedAt?: string;
  createdAt: string;
}

export interface PostListParams {
  platform?: Platform | 'all';
  limit?: number;
  offset?: number;
}

export interface TrendingTopicsParams {
  category?:
    | 'all'
    | 'tech'
    | 'business'
    | 'entertainment'
    | 'sports'
    | 'science'
    | 'health'
    | 'politics';
  timeframe?: '24h' | '7d' | '30d';
}

export interface TrendingTopic {
  topic: string;
  volume: number;
  growth: number;
  category: string;
  relatedKeywords: string[];
}

export interface CreditsUsage {
  available: number;
  used: number;
  total: number;
  breakdown: {
    videos: number;
    articles: number;
    images: number;
    music: number;
    avatars: number;
  };
  resetDate?: string;
}
