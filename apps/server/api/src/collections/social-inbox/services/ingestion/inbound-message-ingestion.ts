import type {
  SocialConversationAvailability,
  SocialConversationDocument,
  SocialMessage,
  SocialMessageDocument,
} from '@api/collections/social-inbox/schemas/social-inbox.schema';
import {
  type ReceivedMessageStore,
  readHeldRows,
  storeReceivedMessage,
} from '@api/collections/social-inbox/services/ingestion/received-message-store';
import {
  clamp,
  getAvailability,
  normalizePlatform,
  sanitizeBody,
} from '@api/collections/social-inbox/services/social-inbox.helpers';
import {
  type InboundSocialMessageInput,
  type SocialInboxScope,
  type XReplyTargetPost,
} from '@api/collections/social-inbox/services/social-inbox.types';
import type { SocialInboxRealtimeService } from '@api/collections/social-inbox/services/social-inbox-realtime.service';
import { normalizeProviderText } from '@api/helpers/utils/provider-text/provider-text.util';
import { scopedWhere } from '@api/index';
import type { TwitterInboxTweet } from '@api/services/integrations/twitter/services/twitter-inbox.service';
import {
  Platform,
  SocialConversationType,
  SocialMessageDirection,
  SocialMessageOrigin,
  SocialMessageType,
  SocialMessageWorkflowTriggerStatus,
} from '@genfeedai/contracts';
import { type Prisma, toPrismaJson } from '@genfeedai/prisma';

type ConnectedCredentialAccount = {
  externalHandle?: string | null;
  externalId?: string | null;
  externalName?: string | null;
  label?: string | null;
  userId?: string | null;
  username?: string | null;
};

export function accountFieldsFromCredential(
  credential: ConnectedCredentialAccount,
  fallbackUserId?: string,
) {
  return {
    accountExternalId: credential.externalId ?? undefined,
    accountHandle:
      credential.externalHandle ?? credential.username ?? undefined,
    accountName: credential.externalName ?? credential.label ?? undefined,
    userId: credential.userId ?? fallbackUserId,
  };
}

export type SyncedItem = {
  input: InboundSocialMessageInput;
  messageId: string;
  threadId: string;
};

export function toXPostReplyItem(
  credential: Parameters<typeof accountFieldsFromCredential>[0] & {
    id: string;
  },
  scope: SocialInboxScope,
  post: XReplyTargetPost,
  reply: TwitterInboxTweet,
): SyncedItem {
  return {
    input: {
      ...accountFieldsFromCredential(credential, scope.userId),
      body: reply.text,
      brandId: post.brandId,
      conversationType: SocialConversationType.COMMENT,
      createdAt: reply.createdAt,
      credentialId: credential.id,
      externalConversationId: reply.conversationId,
      externalMessageId: reply.tweetId,
      externalParentId: reply.tweetId,
      externalParentMessageId: reply.inReplyToId ?? undefined,
      externalThreadId: reply.conversationId,
      organizationId: scope.organizationId,
      participantAvatarUrl: reply.authorAvatarUrl,
      participantExternalId: reply.authorId,
      participantHandle: reply.authorUsername,
      participantName: reply.authorName ?? reply.authorUsername,
      platform: Platform.TWITTER,
      ...(post.isNative ? { sourcePostId: post.id } : { postId: post.id }),
      sourceContentId: String(post.externalId),
      sourceContentTitle: post.label ?? post.description,
      sourceContentType: 'tweet',
      sourceContentUrl: post.url ?? `https://x.com/i/status/${post.externalId}`,
    },
    messageId: reply.tweetId,
    threadId: reply.conversationId,
  };
}

/**
 * Messages older than 24 hours when first ingested are historical backfills
 * (social APIs do not expose a "read on platform" flag for comments/mentions),
 * so they are stored without incrementing `unreadCount` or flooding Needs You.
 */
const BACKFILL_UNREAD_WINDOW_MS = 24 * 60 * 60 * 1000;

export type InboundMessageIngestPorts = {
  now?: () => Date;
  prisma: ReceivedMessageStore;
  realtime: Pick<SocialInboxRealtimeService, 'emit'>;
  hasWorkflowQueue: () => boolean;
  isByOrganizationAccount: (
    input: InboundSocialMessageInput,
  ) => Promise<boolean>;
  queueCommentTrigger: (
    input: InboundSocialMessageInput,
    message: SocialMessage,
    conversation: SocialConversationDocument,
  ) => Promise<void>;
};

/**
 * Stores a comment or message someone wrote to the brand, once.
 * @throws HeldByOtherBrandError when a brand the caller may not see holds it.
 */
export async function ingestInboundSocialMessage(
  input: InboundSocialMessageInput,
  ports: InboundMessageIngestPorts,
): Promise<SocialMessageDocument> {
  const platform = normalizePlatform(input.platform);
  const body = sanitizeBody(input.body);
  const messageCreatedAt = input.createdAt ?? new Date();
  const availability = getAvailability({
    conversationType: input.conversationType,
    externalParentId: input.externalParentId,
    lastInboundAt: messageCreatedAt,
    participantExternalId: input.participantExternalId,
    platform,
    sourceContentId: input.sourceContentId,
  });

  const reach = { ...input, platform };
  const held = await readHeldRows(reach, ports.prisma);
  // The brand's own reply, read back by a sync: it is already stored, so it
  // neither opens a thread nor starts a workflow.
  if (held.stored?.direction === SocialMessageDirection.OUTBOUND)
    return held.stored;

  // Asked before anything is stored: if it fails, the comment stays unknown and
  // the next sync brings it back. Once stored, X would not list it again.
  const mayTriggerWorkflow =
    !input.isBackfill &&
    ports.hasWorkflowQueue() &&
    !(await ports.isByOrganizationAccount(input));

  const row = {
    body,
    brandId: input.brandId,
    createdAt: messageCreatedAt,
    credentialId: input.credentialId,
    direction: SocialMessageDirection.INBOUND,
    externalMessageId: input.externalMessageId,
    externalParentMessageId: input.externalParentMessageId,
    isInboxVisible: true,
    metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
    messageType:
      input.conversationType === SocialConversationType.DM
        ? SocialMessageType.DM
        : SocialMessageType.COMMENT,
    organizationId: input.organizationId,
    origin: SocialMessageOrigin.SYNC,
    platform,
    postId: input.postId,
    publishedAt: messageCreatedAt,
    senderAvatarUrl: clamp(input.participantAvatarUrl, 2048),
    senderExternalId: clamp(input.participantExternalId, 512),
    senderHandle: clamp(input.participantHandle, 280),
    senderName: clamp(input.participantName, 280),
    sourcePostId: input.sourcePostId,
    sourceUrl: clamp(input.sourceContentUrl, 2048),
    status: 'received',
    userId: input.userId,
    // Kept on the row: a later sync that lists the comment again must not start
    // the workflow the backfill left out.
    workflowTriggerStatus: input.isBackfill
      ? SocialMessageWorkflowTriggerStatus.SKIPPED
      : mayTriggerWorkflow && input.userId
        ? SocialMessageWorkflowTriggerStatus.PENDING
        : undefined,
  };

  const received = await storeReceivedMessage(
    reach,
    held,
    {
      message: row,
      thread: toThreadRow({
        ...input,
        availability,
        body,
        createdAt: messageCreatedAt,
        platform,
      }),
    },
    ports.prisma,
  );
  if ('ownReply' in received) return received.ownReply;
  const { conversation, isNew, message } = received;
  if (!isNew) {
    if (mayTriggerWorkflow)
      await ports.queueCommentTrigger(input, message, conversation);
    return message;
  }

  // Batches are reverse-chronological: only the newest message advances the
  // preview. Only messages within the 24h live window that the platform does
  // not already report as read count as unread, so historical backfills do not
  // resurface already-seen notifications. inboundSequence moves in lockstep
  // with unreadCount: a read receipt derives what is still unread from
  // `inboundSequence - seen`, so a message that never counted as unread must
  // not look like an unseen one.
  const now = ports.now ? ports.now() : new Date();
  const isWithinUnreadWindow =
    !input.isBackfill &&
    !input.isReadOnPlatform &&
    now.getTime() - messageCreatedAt.getTime() <= BACKFILL_UNREAD_WINDOW_MS;
  const unreadIncrement = isWithinUnreadWindow
    ? { inboundSequence: { increment: 1 }, unreadCount: { increment: 1 } }
    : {};

  const previewAdvanced = await ports.prisma.socialConversation.updateMany({
    data: {
      latestMessageAt: messageCreatedAt,
      latestMessageText: clamp(body, 500),
      lastInboundAt: messageCreatedAt,
      ...unreadIncrement,
      updatedAt: now,
    },
    where: scopedWhere(input.organizationId, {
      id: conversation.id,
      OR: [
        { latestMessageAt: null },
        { latestMessageAt: { lte: messageCreatedAt } },
      ],
    }),
  });

  if (previewAdvanced.count === 0) {
    await ports.prisma.socialConversation.updateMany({
      data: {
        ...unreadIncrement,
        updatedAt: now,
      },
      where: scopedWhere(input.organizationId, { id: conversation.id }),
    });
  }

  // A new live reply reopens an archived thread (common inbox behavior), which
  // keeps unreadCount > 0 and status === 'archived' mutually exclusive —
  // the invariant unreadFilter() and the bell's checks rely on.
  if (isWithinUnreadWindow) {
    await ports.prisma.socialConversation.updateMany({
      data: { status: 'open', updatedAt: now },
      where: scopedWhere(input.organizationId, {
        id: conversation.id,
        status: 'archived',
      }),
    });
  }

  if (mayTriggerWorkflow) {
    await ports.queueCommentTrigger(input, message, conversation);
  }

  if (!input.isBackfill)
    await ports.realtime.emit(conversation, 'message-created');

  return message;
}

function toThreadRow(
  input: InboundSocialMessageInput & {
    availability: SocialConversationAvailability;
    body: string;
    createdAt: Date;
    platform: string;
  },
): Prisma.SocialConversationUncheckedCreateInput {
  return {
    accountExternalId: clamp(input.accountExternalId, 512),
    accountHandle: clamp(input.accountHandle, 280),
    accountName: clamp(input.accountName, 280),
    availability: toPrismaJson(input.availability),
    automationState: 'manual',
    brandId: input.brandId,
    conversationType: input.conversationType,
    credentialId: input.credentialId,
    externalConversationId: input.externalConversationId,
    externalParentId: clamp(input.externalParentId, 512),
    externalThreadId: clamp(input.externalThreadId, 512),
    isInboxVisible: true,
    lastInboundAt: input.createdAt,
    latestMessageAt: input.createdAt,
    latestMessageText: clamp(input.body, 500),
    metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
    organizationId: input.organizationId,
    participantAvatarUrl: clamp(input.participantAvatarUrl, 2048),
    participantExternalId: clamp(input.participantExternalId, 512),
    participantHandle: clamp(input.participantHandle, 280),
    participantName: clamp(input.participantName, 280),
    platform: input.platform,
    postId: input.postId,
    sourceContentId: clamp(input.sourceContentId, 512),
    sourceContentTitle: normalizeProviderText(
      input.sourceContentTitle,
      500,
      '…',
    ),
    sourceContentType: clamp(input.sourceContentType, 100),
    sourceContentUrl: clamp(input.sourceContentUrl, 2048),
    sourcePostId: input.sourcePostId,
    status: 'open',
    unreadCount: 0,
    userId: input.userId,
  };
}
