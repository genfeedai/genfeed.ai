import {
  mergeCommentMetadata,
  readCollectedDetails,
} from '@api/collections/social-inbox/services/comments/comment-metadata.util';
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
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { isCapturedReply } from '@helpers/content/source-post-publication.helper';
import { traced } from '@libs/tracing/traced';

/** Where an inbox sync cuts a text off. */
const SYNCED_TEXT_LENGTH = 10_000;
/** Reads again this often when others keep changing the same comment. */
const MAX_MERGES = 10;

const EXISTING_COMMENT_SELECT = {
  body: true,
  conversation: {
    select: { externalConversationId: true, isInboxVisible: true },
  },
  conversationId: true,
  createdAt: true,
  credentialId: true,
  direction: true,
  externalParentMessageId: true,
  id: true,
  metadata: true,
  origin: true,
  parentMessageId: true,
  postId: true,
  publishedAt: true,
  senderAvatarUrl: true,
  senderExternalId: true,
  senderHandle: true,
  senderName: true,
  sourcePostId: true,
  sourceUrl: true,
  updatedAt: true,
} satisfies Prisma.SocialMessageSelect;

/** What a sync or the extension can know about a reply and its send does not. */
const COPIED_DETAILS_SELECT = {
  externalParentMessageId: true,
  parentMessageId: true,
  senderAvatarUrl: true,
  senderExternalId: true,
  senderHandle: true,
  senderName: true,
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
    const writtenAt = input.publishedAt ?? input.seenAt;
    const created = await db.socialMessage.createMany({
      data: {
        body: input.body.trim(),
        brandId: input.brandId,
        conversationId,
        // The inbox orders a thread by `createdAt`, so a synced comment keeps the
        // time it was published, like an ingested one.
        ...(writtenAt ? { createdAt: writtenAt } : {}),
        credentialId: input.credentialId,
        direction: input.direction,
        externalMessageId: input.externalMessageId,
        externalParentMessageId: input.externalParentMessageId,
        isInboxVisible: isOutbound,
        messageType: isOutbound
          ? SocialMessageType.REPLY
          : SocialMessageType.COMMENT,
        metadata: mergeCommentMetadata(null, input) ?? {},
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
 * Frees an external id that a sync or the extension stored before the send that
 * produced it was confirmed. The sent row keeps the id and takes over what only
 * the copy knew; replies to the copy move under it.
 */
export const releaseSyncedCopy = traced(
  'releaseSyncedCopy',
  async (
    db: CommentStore,
    identity: CommentIdentity,
    keepId: string,
  ): Promise<void> => {
    const findCopy = () =>
      db.socialMessage.findFirst({
        select: {
          conversationId: true,
          id: true,
          metadata: true,
          updatedAt: true,
          ...COPIED_DETAILS_SELECT,
        },
        where: scopedWhere(identity.organizationId, {
          brandId: identity.brandId,
          externalMessageId: identity.externalMessageId,
          id: { not: keepId },
          idempotencyKey: null,
          // What a sync or the extension saw; every other origin is a send.
          origin: {
            in: [
              SocialMessageOrigin.EXTENSION,
              SocialMessageOrigin.NATIVE,
              SocialMessageOrigin.SYNC,
            ],
          },
          platform: normalizePlatform(identity.platform),
        }),
      });
    // Retired first, as it was read: whoever adds to it meanwhile is read too.
    let copy = await findCopy();
    for (let attempt = 1; copy; attempt += 1) {
      const retired = await db.socialMessage.updateMany({
        data: { externalMessageId: null, isDeleted: true },
        where: scopedWhere(identity.organizationId, {
          id: copy.id,
          updatedAt: copy.updatedAt,
        }),
      });
      if (retired.count > 0) break;
      if (attempt === MAX_MERGES)
        throw new Error('The synced copy of a sent reply keeps changing');
      copy = await findCopy();
    }
    if (!copy) return;
    await db.socialMessage.updateMany({
      data: { parentMessageId: keepId },
      where: scopedWhere(identity.organizationId, { parentMessageId: copy.id }),
    });
    // What the copy replaced, hidden or not, leads to the row that stays.
    const replaced = scopedWhere(identity.organizationId, {
      brandId: identity.brandId,
      isDeleted: undefined,
      replacedByMessageId: copy.id,
    });
    await db.sourcePost.updateMany({
      data: { replacedByMessageId: keepId },
      where: replaced,
    });
    await db.post.updateMany({
      data: { replacedByMessageId: keepId },
      where: replaced,
    });
    const kept = await db.socialMessage.findFirst({
      select: {
        conversationId: true,
        metadata: true,
        ...COPIED_DETAILS_SELECT,
      },
      where: scopedWhere(identity.organizationId, { id: keepId }),
    });
    if (kept) {
      await moveOutsideThread(
        db,
        identity.organizationId,
        copy.conversationId,
        kept.conversationId,
      );
      const {
        conversationId: _thread,
        id: _copyId,
        metadata: copied,
        updatedAt: _updatedAt,
        ...details
      } = copy;
      const capture = readRecord(copied).extensionCapture;
      const metadata = mergeCommentMetadata(kept.metadata, {
        collected: readCollectedDetails(copied),
        extensionCapture: capture ? (capture as Prisma.JsonObject) : null,
      });
      const missing = Object.fromEntries(
        Object.entries(details).filter(
          ([field, value]) => value && !kept[field as keyof typeof kept],
        ),
      );
      await db.socialMessage.updateMany({
        data: { ...missing, ...(metadata ? { metadata } : {}) },
        where: scopedWhere(identity.organizationId, { id: keepId }),
      });
    }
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
  attempt = 1,
): Promise<UpsertCommentResult | null> {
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
    ...missingContent(existing, input),
  };
  const metadata = mergeCommentMetadata(existing.metadata, input);
  if (metadata) data.metadata = metadata;

  const known = {
    ...input,
    externalParentMessageId:
      input.externalParentMessageId ?? existing.externalParentMessageId,
  };
  if (!existing.externalParentMessageId && known.externalParentMessageId)
    data.externalParentMessageId = known.externalParentMessageId;

  let conversationId = existing.conversationId;
  const isPostLinked = Boolean(existing.postId || existing.sourcePostId);
  const isProvisional = isInProvisionalThread(existing, known);
  if (!isPostLinked || !existing.parentMessageId || isProvisional) {
    const links = await resolveCommentLinks(db, known, isPostLinked);
    if (links.postId) data.postId = links.postId;
    if (links.sourcePostId) data.sourcePostId = links.sourcePostId;
    if (!existing.parentMessageId && links.parentMessageId)
      data.parentMessageId = links.parentMessageId;
    if (isProvisional) {
      const threadId =
        links.parentConversationId ??
        (await findOrCreateThread(db, known, links, threadKey(known)));
      if (threadId && threadId !== conversationId) {
        conversationId = threadId;
        data.conversationId = threadId;
      }
    }
  }

  if (Object.keys(data).length > 0) {
    const merged = await db.socialMessage.updateMany({
      data,
      where: scopedWhere(input.organizationId, {
        id: existing.id,
        updatedAt: existing.updatedAt,
      }),
    });
    if (merged.count === 0) {
      // Someone else wrote first, or a confirmed send took the comment over:
      // what is known here is added to what is stored now.
      const current = await findComment(db, input);
      if (!current) return null;
      if (attempt === MAX_MERGES)
        throw new Error('A comment keeps changing while it is stored');
      return mergeComment(db, current, input, attempt + 1);
    }
    if (conversationId !== existing.conversationId)
      await moveOutsideThread(
        db,
        input.organizationId,
        existing.conversationId,
        conversationId,
      );
  }
  const isOutbound =
    isPromoted || existing.direction === SocialMessageDirection.OUTBOUND;
  if (isOutbound && (isPromoted || data.conversationId || data.body)) {
    await advanceThreadPreview(db, conversationId, {
      ...input,
      body: existing.body || input.body,
      publishedAt:
        existing.publishedAt ?? input.publishedAt ?? existing.createdAt,
    });
  }
  return { conversationId, id: existing.id, isCreated: false };
}

/**
 * Moves everything out of a thread that never was in the inbox. All of it
 * answers the same comment, so it belongs in the real thread together.
 */
async function moveOutsideThread(
  db: CommentStore,
  organizationId: string,
  fromId: string,
  toId: string,
): Promise<void> {
  if (fromId === toId) return;
  await db.socialMessage.updateMany({
    data: { conversationId: toId },
    where: scopedWhere(organizationId, {
      conversation: { isInboxVisible: false },
      conversationId: fromId,
    }),
  });
}

/** What the first writer left out or cut off; replaces nothing else. */
function missingContent(
  existing: ExistingComment,
  input: UpsertCommentInput,
): Prisma.SocialMessageUncheckedUpdateManyInput {
  const { sender } = input;
  const body = input.body.trim();
  const isCutOff =
    existing.body.length === SYNCED_TEXT_LENGTH &&
    body.length > existing.body.length &&
    body.startsWith(existing.body);
  return {
    ...((!existing.body && body) || isCutOff ? { body } : {}),
    ...(!existing.senderAvatarUrl && sender?.avatarUrl
      ? { senderAvatarUrl: clamp(sender.avatarUrl, 2048) }
      : {}),
    ...(!existing.senderExternalId && sender?.externalId
      ? { senderExternalId: clamp(sender.externalId, 512) }
      : {}),
    ...(!existing.senderHandle && sender?.handle
      ? { senderHandle: clamp(sender.handle, 280) }
      : {}),
    ...(!existing.senderName && sender?.name
      ? { senderName: clamp(sender.name, 280) }
      : {}),
  };
}

/**
 * Stored before its thread was known, a comment stands in one named after
 * itself or after what it answers. A thread in the inbox is never provisional.
 */
function isInProvisionalThread(
  existing: ExistingComment,
  input: UpsertCommentInput,
): boolean {
  const { externalConversationId, isInboxVisible } = existing.conversation;
  return (
    !isInboxVisible &&
    (externalConversationId === input.externalMessageId ||
      externalConversationId === input.externalParentMessageId)
  );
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
  isPostLinked = false,
): Promise<CommentLinks> {
  // What it answers wins over the post and the head of the thread.
  const candidates = [
    ...new Set(
      [
        input.externalParentMessageId,
        input.postExternalId,
        input.conversationExternalId,
      ].filter(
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
  if (isPostLinked) return { ...parentLinks, postId: null, sourcePostId: null };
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
      latestMessageAt: input.publishedAt ?? input.seenAt,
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
  const at = input.publishedAt ?? input.seenAt ?? new Date();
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
