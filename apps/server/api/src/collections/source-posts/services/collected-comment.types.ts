import type { SourcePostMetrics } from '@genfeedai/contracts/interfaces';
import type { SourcePostPublicationInput } from '@helpers/content/source-post-publication.helper';

export interface CollectedCommentInput {
  brandId: string;
  credentialId?: string | null;
  /** The item comes from the brand's own connected account. */
  isOwnAccount: boolean;
  /** Its stored row already points at a comment. */
  isReplaced?: boolean;
  organizationId: string;
  post: SourcePostPublicationInput & {
    authorAvatarUrl?: string | null;
    authorDisplayName?: string | null;
    authorFollowersCount?: number | null;
    authorHandle?: string | null;
    authorId?: string | null;
    collectedAt?: Date;
    contentType: string;
    externalId: string;
    hashtags?: string[];
    mediaUrls?: string[];
    metrics?: SourcePostMetrics;
    publishedAt?: Date | null;
    raw?: Record<string, unknown>;
    sourceUrl?: string | null;
    thumbnailUrl?: string | null;
  };
  /** The source whose feed it was collected for. */
  sourceId: string;
}
