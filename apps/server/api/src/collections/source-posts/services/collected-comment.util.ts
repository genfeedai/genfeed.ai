import { upsertComment } from '@api/collections/social-inbox/services/comments/upsert-comment';
import type { CommentStore } from '@api/collections/social-inbox/services/comments/upsert-comment.types';
import type { CollectedCommentInput } from '@api/collections/source-posts/services/collected-comment.types';
import {
  SocialMessageDirection,
  SocialMessageOrigin,
} from '@genfeedai/contracts';
import {
  readSourcePostReferences,
  toSourcePostKind,
} from '@helpers/content/source-post-publication.helper';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

/**
 * Keeps a collected reply as a comment too: the brand's own when it comes from
 * its own account, else an observed one. A thread segment stays a post, and an
 * item whose reply state is unknown is left alone.
 *
 * The collected post is already stored, so a failure is logged and collection
 * goes on; the reply stays in `source_posts`.
 */
export const recordCollectedComment = traced(
  'recordCollectedComment',
  async (
    db: CommentStore,
    logger: Pick<LoggerService, 'error'>,
    input: CollectedCommentInput,
  ): Promise<void> => {
    const { post } = input;
    if (toSourcePostKind(post) !== 'REPLY') return;
    const { conversationExternalId, inReplyToExternalId } =
      readSourcePostReferences(post.raw);
    try {
      await upsertComment(db, {
        body: post.text ?? '',
        brandId: input.brandId,
        conversationExternalId,
        // Only the brand's own account is a connection an inbox sync resumes from.
        credentialId: input.isOwnAccount ? input.credentialId : null,
        direction: input.isOwnAccount
          ? SocialMessageDirection.OUTBOUND
          : SocialMessageDirection.OBSERVED,
        externalMessageId: post.externalId,
        externalParentMessageId: inReplyToExternalId,
        organizationId: input.organizationId,
        origin: input.isOwnAccount
          ? SocialMessageOrigin.NATIVE
          : SocialMessageOrigin.SYNC,
        platform: post.platform,
        publishedAt: post.publishedAt,
        sender: {
          avatarUrl: post.authorAvatarUrl,
          externalId: post.authorId,
          handle: post.authorHandle,
          name: post.authorDisplayName,
        },
        sourceUrl: post.sourceUrl,
      });
    } catch (error: unknown) {
      logger.error('Collected reply was not stored as a comment', {
        error: error instanceof Error ? error.message : String(error),
        externalId: post.externalId,
        organizationId: input.organizationId,
      });
    }
  },
);
