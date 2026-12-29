import {
  readCollectedDetails,
  withoutCollectedSource,
} from '@api/collections/social-inbox/services/comments/comment-metadata.util';
import { upsertComment } from '@api/collections/social-inbox/services/comments/upsert-comment';
import type {
  CommentStore,
  UpsertCommentResult,
} from '@api/collections/social-inbox/services/comments/upsert-comment.types';
import type { CollectedCommentInput } from '@api/collections/source-posts/services/collected-comment.types';
import { findFeedItem } from '@api/collections/source-posts/services/collected-replies/collected-reply.read';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  SocialMessageDirection,
  SocialMessageOrigin,
} from '@genfeedai/contracts';
import type { Prisma, SourcePost } from '@genfeedai/prisma';
import { readSourcePostReferences } from '@helpers/content/source-post-publication.helper';
import { traced } from '@libs/tracing/traced';

/** Reads again this often when others keep changing the same comment. */
const MAX_DROPS = 10;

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
  async <
    Row extends { id: string; isDeleted?: boolean; organizationId: string },
  >(
    db: Pick<Prisma.TransactionClient, 'sourcePost'>,
    row: Row,
  ): Promise<Row> => {
    if (!row.isDeleted) return row;
    const shown = await db.sourcePost.updateMany({
      data: { isDeleted: false },
      where: scopedWhere(row.organizationId, {
        id: row.id,
        isDeleted: true,
        replacedByMessageId: null,
      }),
    });
    return shown.count > 0 ? { ...row, isDeleted: false } : row;
  },
);

/**
 * The collected items that are stored as replies already. A provider does not
 * always repeat that something is a reply, and it must not come back as a post.
 * What a person deleted counts too: it stays deleted.
 */
export const findStoredReplyIds = traced(
  'findStoredReplyIds',
  async (
    db: Pick<Prisma.TransactionClient, 'socialMessage'>,
    scope: { brandId: string; organizationId: string },
    platform: string,
    externalIds: string[],
  ): Promise<Set<string>> => {
    if (externalIds.length === 0) return new Set();
    const messages = await db.socialMessage.findMany({
      select: { direction: true, externalMessageId: true, metadata: true },
      take: externalIds.length * 2,
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        externalMessageId: { in: externalIds },
        isDeleted: undefined,
        platform,
      }),
    });
    return new Set(
      messages.flatMap(({ direction, externalMessageId, metadata }) =>
        externalMessageId &&
        // A mention in the inbox can be a post of its own.
        (direction === SocialMessageDirection.OBSERVED ||
          readCollectedDetails(metadata))
          ? [externalMessageId]
          : [],
      ),
    );
  },
);

/**
 * Keeps a collected reply as a comment and never as a collected post. A row an
 * earlier version stored for it points at the comment from then on, so no read
 * counts the reply twice.
 *
 * Returns the reply as the feeds show it, or null when a person deleted it.
 */
export const recordCollectedReply = traced(
  'recordCollectedReply',
  async (
    prisma: Pick<PrismaService, '$transaction'>,
    input: CollectedCommentInput,
  ): Promise<SourcePost | null> =>
    prisma.$transaction(async (tx) => {
      const comment = await storeCollectedReply(tx, input);
      if (!comment) return null;
      await tx.sourcePost.updateMany({
        data: { replacedByMessageId: comment.id },
        where: scopedWhere(input.organizationId, {
          brandId: input.brandId,
          externalId: input.post.externalId,
          sourceId: input.sourceId,
        }),
      });
      const found = await findFeedItem(
        tx,
        input.organizationId,
        comment.id,
        input.brandId,
      );
      return found?.item ?? null;
    }),
);

/**
 * Takes a reply out of one source's feed; the comment itself stays. It changes
 * only what it has read, so a collection adding another source is not undone.
 */
export const dropCollectedSource = traced(
  'dropCollectedSource',
  async (
    db: Pick<Prisma.TransactionClient, 'socialMessage'>,
    scope: { brandId: string; organizationId: string },
    commentId: string,
    sourceId: string,
  ): Promise<void> => {
    for (let attempt = 0; attempt < MAX_DROPS; attempt += 1) {
      const comment = await db.socialMessage.findFirst({
        select: { metadata: true, updatedAt: true },
        where: scopedWhere(scope.organizationId, {
          brandId: scope.brandId,
          id: commentId,
        }),
      });
      if (!comment) return;
      const dropped = await db.socialMessage.updateMany({
        data: { metadata: withoutCollectedSource(comment.metadata, sourceId) },
        where: scopedWhere(scope.organizationId, {
          brandId: scope.brandId,
          id: commentId,
          updatedAt: comment.updatedAt,
        }),
      });
      if (dropped.count > 0) return;
    }
    throw new Error('A reply keeps changing while it leaves a feed');
  },
);
