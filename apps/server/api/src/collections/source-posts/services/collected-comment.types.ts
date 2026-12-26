import type { SourcePostPublicationInput } from '@helpers/content/source-post-publication.helper';

export interface CollectedCommentInput {
  brandId: string;
  credentialId?: string | null;
  /** The item comes from the brand's own connected account. */
  isOwnAccount: boolean;
  organizationId: string;
  post: SourcePostPublicationInput & {
    authorAvatarUrl?: string | null;
    authorDisplayName?: string | null;
    authorHandle?: string | null;
    authorId?: string | null;
    externalId: string;
    publishedAt?: Date | null;
    sourceUrl?: string | null;
  };
}
