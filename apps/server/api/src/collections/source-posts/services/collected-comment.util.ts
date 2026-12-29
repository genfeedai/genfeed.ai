import { upsertComment } from '@api/collections/social-inbox/services/comments/upsert-comment';
import type {
  CommentStore,
  UpsertCommentResult,
} from '@api/collections/social-inbox/services/comments/upsert-comment.types';
import type { CollectedCommentInput } from '@api/collections/source-posts/services/collected-comment.types';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  SocialMessageDirection,
  SocialMessageOrigin,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import {
  readSourcePostReferences,
  toSourcePostKind,
} from '@helpers/content/source-post-publication.helper';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

/**
 * Stores a collected reply as a comment: the brand's own when it comes from its
 * own account, else an observed one. The comment keeps what the feeds show.
 */
export const storeCollectedReply = traced(
  'storeCollectedReply',
  (
    db: CommentStore,
    input: CollectedCommentInput,
  ): Promise<UpsertCommentResult | null> => {
    const { post } = input;
    const { conversationExternalId, inReplyToExternalId } =
      readSourcePostReferences(post.raw);
    return upsertComment(db, {
      body: post.text ?? '',
      brandId: input.brandId,
      collected: {
        authorFollowersCount: post.authorFollowersCount ?? null,
        collectedAt: (post.collectedAt ?? new Date()).toISOString(),
        contentType: post.contentType,
        hashtags: post.hashtags ?? [],
        mediaUrls: post.mediaUrls ?? [],
        metrics: post.metrics ?? {},
        raw: post.raw ?? {},
        sourceIds: [input.sourceId],
        thumbnailUrl: post.thumbnailUrl ?? null,
      },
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
      seenAt: post.collectedAt,
      sender: {
        avatarUrl: post.authorAvatarUrl,
        externalId: post.authorId,
        handle: post.authorHandle,
        name: post.authorDisplayName,
      },
      sourceUrl: post.sourceUrl,
    });
  },
);

/**
 * Shows a deleted row again once it is collected again, unless a comment has
 * replaced it. The row's own pointer decides, not what this collection can tell
 * about the item: a provider does not always say that something is a reply.
 */
export const reactivateCollectedRow = traced(
  'reactivateCollectedRow',
  async (
    db: Pick<Prisma.TransactionClient, 'sourcePost'>,
    row: { id: string; isDeleted?: boolean; organizationId: string },
  ): Promise<void> => {
    if (!row.isDeleted) return;
    await db.sourcePost.updateMany({
      data: { isDeleted: false },
      where: scopedWhere(row.organizationId, {
        id: row.id,
        isDeleted: true,
        replacedByMessageId: null,
      }),
    });
  },
);

/**
 * Keeps a collected reply as a comment too, and points its collected row at that
 * comment in the same transaction, so no read counts the reply twice. A thread
 * segment stays a post, and an item whose reply state is unknown is left alone.
 *
 * The collected post is already stored, so a failure is logged and collection
 * goes on; the reply stays in `source_posts`.
 */
export const recordCollectedComment = traced(
  'recordCollectedComment',
  async (
    prisma: Pick<PrismaService, '$transaction'>,
    logger: Pick<LoggerService, 'error'>,
    input: CollectedCommentInput,
  ): Promise<void> => {
    if (toSourcePostKind(input.post) !== 'REPLY') return;
    try {
      await prisma.$transaction(async (tx) => {
        const comment = await storeCollectedReply(tx, input);
        if (!comment) return;
        await tx.sourcePost.updateMany({
          data: { replacedByMessageId: comment.id },
          where: scopedWhere(input.organizationId, {
            brandId: input.brandId,
            externalId: input.post.externalId,
            sourceId: input.sourceId,
          }),
        });
      });
    } catch (error: unknown) {
      logger.error('Collected reply was not stored as a comment', {
        error: error instanceof Error ? error.message : String(error),
        externalId: input.post.externalId,
        organizationId: input.organizationId,
      });
    }
  },
);
