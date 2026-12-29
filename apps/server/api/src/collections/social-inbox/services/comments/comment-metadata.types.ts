import type { SourcePostMetrics } from '@genfeedai/contracts/interfaces';

/**
 * What a reply from a followed or own account carries in the feeds and a comment
 * has no column for. Stored as `metadata.collected`.
 */
export interface CollectedReplyDetails {
  authorFollowersCount: number | null;
  collectedAt: string;
  contentType: string;
  hashtags: string[];
  mediaUrls: string[];
  metrics: SourcePostMetrics;
  raw: Record<string, unknown>;
  /** The sources whose feed shows it. */
  sourceIds: string[];
  thumbnailUrl: string | null;
}
