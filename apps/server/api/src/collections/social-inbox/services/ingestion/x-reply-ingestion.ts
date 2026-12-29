import { upsertComment } from '@api/collections/social-inbox/services/comments/upsert-comment';
import type {
  CommentStore,
  UpsertCommentInput,
} from '@api/collections/social-inbox/services/comments/upsert-comment.types';
import {
  type SyncedItem,
  toXPostReplyItem,
} from '@api/collections/social-inbox/services/ingestion/inbound-message-ingestion';
import type {
  SocialInboxScope,
  XReplyTargetPost,
} from '@api/collections/social-inbox/services/social-inbox.types';
import type { TwitterInboxTweet } from '@api/services/integrations/twitter/services/twitter-inbox.service';
import {
  Platform,
  SocialMessageDirection,
  SocialMessageOrigin,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

export type ConnectedCredential = Prisma.CredentialGetPayload<object>;

type IngestCounts = { conversationsCreated: number; messagesCreated: number };

export type XReplyPorts = {
  ingestBatch: (
    items: SyncedItem[],
    organizationId: string,
    platform: string,
    counts: IngestCounts,
  ) => Promise<void>;
  prisma: CommentStore;
};

/**
 * Stores one read of replies: received ones first, so that the brand's own find
 * the thread and the comment they answer.
 */
export const ingestXReplies = traced(
  'ingestXReplies',
  async (
    credential: ConnectedCredential,
    scope: SocialInboxScope,
    replies: ReadonlyArray<{
      post: XReplyTargetPost;
      reply: TwitterInboxTweet;
    }>,
    counts: IngestCounts,
    ports: XReplyPorts,
    isBackfill = false,
  ): Promise<void> => {
    await ports.ingestBatch(
      replies
        .filter(({ reply }) => !reply.isOwn)
        .map(({ post, reply }) => {
          const item = toXPostReplyItem(credential, scope, post, reply);
          return { ...item, input: { ...item.input, isBackfill } };
        }),
      scope.organizationId,
      Platform.TWITTER,
      counts,
    );
    for (const { reply } of replies) {
      if (!reply.isOwn) continue;
      await storeOwnReply(ports.prisma, credential, scope.organizationId, {
        body: reply.text,
        conversationExternalId: reply.conversationId,
        externalMessageId: reply.tweetId,
        externalParentMessageId: reply.inReplyToId,
        platform: Platform.TWITTER,
        publishedAt: reply.createdAt,
        sender: {
          avatarUrl: reply.authorAvatarUrl,
          externalId: reply.authorId,
          handle: reply.authorUsername,
          name: reply.authorName,
        },
        sourceUrl: `https://x.com/${reply.authorUsername ?? 'i'}/status/${reply.tweetId}`,
      });
    }
  },
);

/**
 * A reply the brand wrote on the platform itself. When Genfeed sent it, the
 * stored one is the same comment and nothing is added.
 */
export const storeOwnReply = traced(
  'storeOwnReply',
  async (
    prisma: CommentStore,
    credential: Pick<ConnectedCredential, 'brandId' | 'id'>,
    organizationId: string,
    reply: Omit<
      UpsertCommentInput,
      'brandId' | 'credentialId' | 'direction' | 'organizationId' | 'origin'
    >,
  ): Promise<void> => {
    if (!credential.brandId) return;
    await upsertComment(prisma, {
      ...reply,
      brandId: credential.brandId,
      credentialId: credential.id,
      direction: SocialMessageDirection.OUTBOUND,
      organizationId,
      origin: SocialMessageOrigin.NATIVE,
    });
  },
);
