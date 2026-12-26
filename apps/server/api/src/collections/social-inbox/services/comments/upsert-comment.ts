import type {
  CommentIdentity,
  CommentLinks,
  CommentStore,
  UpsertCommentInput,
  UpsertCommentResult,
} from '@api/collections/social-inbox/services/comments/upsert-comment.types';
import {
  clamp,
  normalizePlatform,
} from '@api/collections/social-inbox/services/social-inbox.helpers';
import {
  OWN_BRAND_FIRST,
  ownBrandOrNone,
} from '@api/collections/social-inbox/services/social-inbox-brand-scope.util';
import { scopedWhere } from '@api/index';
import {
  SocialConversationType,
  SocialMessageDirection,
  SocialMessageOrigin,
  SocialMessageType,
  SourcePostKind,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { isCapturedReply } from '@helpers/content/source-post-publication.helper';
import { traced } from '@libs/tracing/traced';

const MAX_COMMENT_LENGTH = 10_000;

const EXISTING_COMMENT_SELECT = {
  conversation: { select: { externalConversationId: true } },
  conversationId: true,
  credentialId: true,
  direction: true,
  externalParentMessageId: true,
  id: true,
  origin: true,
  parentMessageId: true,
  postId: true,
  publishedAt: true,
  sourcePostId: true,
  sourceUrl: true,
} satisfies Prisma.SocialMessageSelect;

type ExistingComment = Prisma.SocialMessageGetPayload<{
  select: typeof EXISTING_COMMENT_SELECT;
}>;

/**
 * Stores a reply the brand wrote, or one it only saw, as a comment.
 *
 * Every writer calls this, so organization + brand + platform + external id is
 * the one identity: a second call fills in what the first did not know and never
 * adds a row. A comment the brand wrote or received is never turned back into an
 * observed one. Nothing here raises an unread count or starts a workflow.
 *
 * Inserts skip duplicates instead of failing on them, so a concurrent writer
 * cannot abort the caller's transaction.
 *
 * Returns null when a person deleted the comment or its thread.
 */
export const upsertComment = traced(
  'upsertComment',
  async (
    db: CommentStore,
    rawInput: UpsertCommentInput,
  ): Promise<UpsertCommentResult | null> => {
    const input = {
      ...rawInput,
      platform: normalizePlatform(rawInput.platform),
    };
    const existing = await findComment(db, input);
    if (existing) return mergeComment(db, existing, input);

    const links = await resolveCommentLinks(db, input);
    const conversationId =
      links.parentConversationId ??
      (await findOrCreateThread(db, input, links, threadKey(input)));
    if (!conversationId) return null;

    const isOutbound = input.direction === SocialMessageDirection.OUTBOUND;
    const created = await db.socialMessage.createMany({
      data: {
        body: input.body.trim().slice(0, MAX_COMMENT_LENGTH),
        brandId: input.brandId,
        conversationId,
        // The inbox orders a thread by `createdAt`, so a synced comment keeps the
        // time it was published, like an ingested one.
        ...(input.publishedAt ? { createdAt: input.publishedAt } : {}),
        credentialId: input.credentialId,
        direction: input.direction,
        externalMessageId: input.externalMessageId,
        externalParentMessageId: input.externalParentMessageId,
        isInboxVisible: isOutbound,
        messageType: isOutbound
          ? SocialMessageType.REPLY
          : SocialMessageType.COMMENT,
        organizationId: input.organizationId,
        origin: input.origin,
        parentMessageId: links.parentMessageId,
        platform: input.platform,
        postId: links.postId,
        publishedAt: input.publishedAt,
        senderAvatarUrl: clamp(input.sender?.avatarUrl, 2048),
        senderExternalId: clamp(input.sender?.externalId, 512),
        senderHandle: clamp(input.sender?.handle, 280),
        senderName: clamp(input.sender?.name, 280),
        sourcePostId: links.sourcePostId,
        sourceUrl: clamp(input.sourceUrl, 2048),
        status: isOutbound ? 'sent' : 'received',
        userId: input.userId,
      },
      skipDuplicates: true,
    });

    const stored = await findComment(db, input);
    if (!stored) return null;
    if (created.count === 0) return mergeComment(db, stored, input);
    if (isOutbound) await advanceThreadPreview(db, conversationId, input);
    return { conversationId, id: stored.id, isCreated: true };
  },
);

/**
 * Frees an external id that a sync stored before the send that produced it was
 * confirmed. The sent row keeps the id; replies to the copy move under it.
 */
export const releaseSyncedCopy = traced(
  'releaseSyncedCopy',
  async (
    db: CommentStore,
    identity: CommentIdentity,
    keepId: string,
  ): Promise<void> => {
    const copy = await db.socialMessage.findFirst({
      select: { id: true },
      where: scopedWhere(identity.organizationId, {
        brandId: identity.brandId,
        externalMessageId: identity.externalMessageId,
        id: { not: keepId },
        idempotencyKey: null,
        origin: { in: [SocialMessageOrigin.NATIVE, SocialMessageOrigin.SYNC] },
        platform: normalizePlatform(identity.platform),
      }),
    });
    if (!copy) return;
    await db.socialMessage.updateMany({
      data: { parentMessageId: keepId },
      where: scopedWhere(identity.organizationId, { parentMessageId: copy.id }),
    });
    await db.socialMessage.updateMany({
      data: { externalMessageId: null, isDeleted: true },
      where: scopedWhere(identity.organizationId, { id: copy.id }),
    });
  },
);

function findComment(
  db: CommentStore,
  input: CommentIdentity,
): Promise<ExistingComment | null> {
  return db.socialMessage.findFirst({
    select: EXISTING_COMMENT_SELECT,
    where: scopedWhere(input.organizationId, {
      brandId: input.brandId,
      externalMessageId: input.externalMessageId,
      platform: input.platform,
    }),
  });
}

async function mergeComment(
  db: CommentStore,
  existing: ExistingComment,
  input: UpsertCommentInput,
): Promise<UpsertCommentResult> {
  const isPromoted =
    existing.direction === SocialMessageDirection.OBSERVED &&
    input.direction === SocialMessageDirection.OUTBOUND;
  // A sync can store the brand's reply before the tool that sent it reports it.
  const isOriginRefined =
    existing.origin === SocialMessageOrigin.NATIVE &&
    input.direction === SocialMessageDirection.OUTBOUND &&
    input.origin !== SocialMessageOrigin.NATIVE;
  const data: Prisma.SocialMessageUncheckedUpdateManyInput = {
    ...(isPromoted
      ? {
          direction: SocialMessageDirection.OUTBOUND,
          isInboxVisible: true,
          messageType: SocialMessageType.REPLY,
          status: 'sent',
          userId: input.userId,
        }
      : {}),
    ...(isPromoted || isOriginRefined ? { origin: input.origin } : {}),
    ...(!existing.credentialId && input.credentialId
      ? { credentialId: input.credentialId }
      : {}),
    ...(!existing.publishedAt && input.publishedAt
      ? { publishedAt: input.publishedAt }
      : {}),
    ...(!existing.sourceUrl && input.sourceUrl
      ? { sourceUrl: clamp(input.sourceUrl, 2048) }
      : {}),
  };

  let conversationId = existing.conversationId;
  const isUnlinked =
    !existing.postId && !existing.sourcePostId && !existing.parentMessageId;
  if (isUnlinked && (input.externalParentMessageId || input.postId)) {
    const links = await resolveCommentLinks(db, input);
    if (!existing.externalParentMessageId && input.externalParentMessageId)
      data.externalParentMessageId = input.externalParentMessageId;
    if (links.postId) data.postId = links.postId;
    if (links.sourcePostId) data.sourcePostId = links.sourcePostId;
    if (links.parentMessageId) data.parentMessageId = links.parentMessageId;
    // Stored before its thread was known, it stood in a thread of its own.
    if (
      existing.conversation.externalConversationId === input.externalMessageId
    ) {
      const threadId =
        links.parentConversationId ??
        (await findOrCreateThread(db, input, links, threadKey(input)));
      if (threadId && threadId !== conversationId) {
        conversationId = threadId;
        data.conversationId = threadId;
      }
    }
  }

  if (Object.keys(data).length > 0) {
    await db.socialMessage.updateMany({
      data,
      where: scopedWhere(input.organizationId, { id: existing.id }),
    });
  }
  return { conversationId, id: existing.id, isCreated: false };
}

/** The thread, else what the comment answers, else the comment on its own. */
function threadKey(input: UpsertCommentInput): string {
  return (
    input.conversationExternalId ||
    input.externalParentMessageId ||
    input.externalMessageId
  );
}

async function resolveCommentLinks(
  db: CommentStore,
  input: UpsertCommentInput,
): Promise<CommentLinks> {
  // What it answers wins over the head of the thread.
  const candidates = [
    ...new Set(
      [input.externalParentMessageId, input.conversationExternalId].filter(
        (id): id is string => Boolean(id) && id !== input.externalMessageId,
      ),
    ),
  ];
  const nearest = <T extends { externalId: string | null }>(rows: T[]) =>
    rows.sort(
      (a, b) =>
        candidates.indexOf(a.externalId ?? '') -
        candidates.indexOf(b.externalId ?? ''),
    )[0];

  const parent = input.externalParentMessageId
    ? await db.socialMessage.findFirst({
        select: { conversationId: true, id: true },
        where: scopedWhere(input.organizationId, {
          brandId: input.brandId,
          externalMessageId: input.externalParentMessageId,
          platform: input.platform,
        }),
      })
    : null;
  const parentLinks = {
    parentConversationId: parent?.conversationId ?? null,
    parentMessageId: parent?.id ?? null,
  };
  if (input.postId)
    return { ...parentLinks, postId: input.postId, sourcePostId: null };
  if (candidates.length === 0)
    return { ...parentLinks, postId: null, sourcePostId: null };

  const posts = await db.post.findMany({
    orderBy: { createdAt: 'asc' },
    select: { externalId: true, id: true, targetSettings: true },
    take: 10,
    where: scopedWhere(input.organizationId, {
      brandId: input.brandId,
      externalId: { in: candidates },
      platform: input.platform,
    }),
  });
  const post = nearest(
    posts.filter((row) => !isCapturedReply(row.targetSettings)),
  );
  if (post) return { ...parentLinks, postId: post.id, sourcePostId: null };

  const sourcePosts = await db.sourcePost.findMany({
    orderBy: { createdAt: 'asc' },
    select: { externalId: true, id: true },
    take: 10,
    where: scopedWhere(input.organizationId, {
      OR: [{ kind: null }, { kind: { not: SourcePostKind.REPLY } }],
      brandId: input.brandId,
      externalId: { in: candidates },
      platform: input.platform,
    }),
  });
  return {
    ...parentLinks,
    postId: null,
    sourcePostId: nearest(sourcePosts)?.id ?? null,
  };
}

/**
 * The brand's stored thread, else a new one kept out of the inbox until
 * someone writes to the brand in it.
 */
async function findOrCreateThread(
  db: CommentStore,
  input: UpsertCommentInput,
  links: CommentLinks,
  externalConversationId: string,
): Promise<string | null> {
  const find = () =>
    db.socialConversation.findFirst({
      orderBy: OWN_BRAND_FIRST,
      select: { id: true },
      where: scopedWhere(input.organizationId, {
        ...ownBrandOrNone(input.brandId),
        externalConversationId,
        platform: input.platform,
      }),
    });
  const existing = await find();
  if (existing) return existing.id;

  await db.socialConversation.createMany({
    data: {
      brandId: input.brandId,
      conversationType: SocialConversationType.COMMENT,
      credentialId: input.credentialId,
      externalConversationId,
      externalParentId: input.externalParentMessageId,
      externalThreadId: externalConversationId,
      isInboxVisible: false,
      latestMessageAt: input.publishedAt,
      latestMessageText: clamp(input.body.trim(), 500),
      organizationId: input.organizationId,
      platform: input.platform,
      postId: links.postId,
      sourcePostId: links.sourcePostId,
      userId: input.userId,
    },
    skipDuplicates: true,
  });
  return (await find())?.id ?? null;
}

/** A thread already in the inbox shows the brand's newest reply. */
async function advanceThreadPreview(
  db: CommentStore,
  conversationId: string,
  input: UpsertCommentInput,
): Promise<void> {
  const at = input.publishedAt ?? new Date();
  await db.socialConversation.updateMany({
    data: {
      lastOutboundAt: at,
      latestMessageAt: at,
      latestMessageText: clamp(input.body.trim(), 500),
    },
    where: scopedWhere(input.organizationId, {
      OR: [{ latestMessageAt: null }, { latestMessageAt: { lte: at } }],
      id: conversationId,
      isInboxVisible: true,
    }),
  });
}
