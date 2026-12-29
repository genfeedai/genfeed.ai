import type {
  BreakoutExposureEvidence,
  BreakoutExposureMetric,
} from '@genfeedai/contracts/interfaces';
import type { LearningFormat } from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';

export type TwitterTimelineResponse = {
  data?: Array<{
    id: string;
    text?: string;
    created_at?: string;
    author_id?: string;
    /** Language X detected, as a BCP47 tag. */
    lang?: string;
    /** The first post of the thread this one is in. */
    conversation_id?: string;
    in_reply_to_user_id?: string;
    referenced_tweets?: Array<{ type: string; id: string }>;
    attachments?: { media_keys?: string[] };
    organic_metrics?: { impression_count?: number };
    public_metrics?: {
      impression_count?: number;
      like_count?: number;
      reply_count?: number;
      retweet_count?: number;
    };
  }>;
  includes?: {
    media?: Array<{
      media_key?: string;
      type: string;
      url?: string;
      preview_image_url?: string;
      variants?: Array<{
        bit_rate?: number;
        content_type?: string;
        url?: string;
      }>;
    }>;
    users?: Array<{
      id: string;
      username?: string;
      name?: string;
      profile_image_url?: string;
      public_metrics?: { followers_count?: number };
    }>;
  };
};

export interface TwitterListResponse {
  data?: { id: string; name?: string };
}

export interface TwitterListTimelineOptions {
  excludeRetweets?: boolean;
  maxResults?: number;
  /** Only posts newer than this id. */
  sinceId?: string;
}

export interface TwitterTimelinePost {
  id: string;
  text: string;
  nativeAuthorVerified?: boolean;
  nativeFormat?: LearningFormat;
  attachmentMediaKeys?: string[];
  breakoutExposures?: Partial<
    Record<BreakoutExposureMetric, BreakoutExposureEvidence>
  >;
  /** `video` for video and animated GIF, `image` for photos, else `tweet`. */
  contentType?: 'image' | 'tweet' | 'video';
  /** Playable mp4 for video, the photo url for images. */
  mediaUrls?: string[];
  /** The smallest mp4 X offers, for a reader that must stay under a size. */
  compactVideoUrl?: string;
  thumbnailUrl?: string;
  createdAt?: Date;
  authorId?: string;
  authorUsername?: string;
  authorName?: string;
  authorAvatarUrl?: string;
  authorFollowersCount?: number;
  isRetweet: boolean;
  /** The replied-to ACCOUNT, not the post: see `inReplyToPostId`. */
  inReplyToId: string | null;
  conversationId?: string;
  inReplyToPostId?: string;
  quotedPostId?: string;
  /** Language X detected, as a BCP47 tag. */
  language?: string;
  /** Each count is absent when X returned none for this post. */
  metrics?: {
    likes?: number;
    comments?: number;
    shares?: number;
    /** Impressions. */
    views?: number;
  };
}
