import {
  extensionPublicationAnalyticsAvailability,
  extensionPublicationAnalyticsError,
  extensionPublicationAuthorMatchesCredential,
  extensionPublicationCaptureResult,
  type NormalizedExtensionPublication,
  normalizeExtensionPublication,
  parseExtensionPublicationCaptureInput,
  resolveExtensionPublicationObservedVisibility,
} from '@api/collections/posts/services/post-publication-capture.util';
import { upsertComment } from '@api/collections/social-inbox/services/comments/upsert-comment';
import type {
  CommentStore,
  UpsertCommentResult,
} from '@api/collections/social-inbox/services/comments/upsert-comment.types';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  PostVisibility,
  SocialMessageDirection,
  SocialMessageOrigin,
  TargetExecutionState,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { projectLegacyPostStatus } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  ExtensionPublicationCaptureInput,
  ExtensionPublicationCaptureResult,
  ExtensionPublicationCaptureScope,
  PublicationCaptureOptions,
} from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import { PostCategory, Prisma } from '@genfeedai/prisma';
import { isCapturedReply } from '@helpers/content/source-post-publication.helper';
import { traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';

const DIGITS_ONLY_PATTERN = /^\d+$/;
const LEADING_AT_SIGN_PATTERN = /^@/;
/** A thread is a handful of posts; this only bounds a malformed one. */
const THREAD_POST_LIMIT = 500;
/** How far up a captured reply is followed; this only bounds a malformed one. */
const THREAD_DEPTH_LIMIT = 50;

const CAPTURE_PARENT_SELECT = {
  credentialId: true,
  id: true,
  parentId: true,
  targetSettings: true,
} satisfies Prisma.PostSelect;

type CaptureParent = Prisma.PostGetPayload<{
  select: typeof CAPTURE_PARENT_SELECT;
}>;

export function publicationIdentities(
  platform: ExtensionPublicationCaptureInput['platform'],
  normalized: NormalizedExtensionPublication,
) {
  const identities: Prisma.PostWhereInput[] = [];
  if (normalized.externalId)
    identities.push({ externalId: normalized.externalId });
  if (normalized.url) identities.push({ url: normalized.url });
  // Several URL forms (for example Instagram /p/ and /reel/) name one
  // publication; the persisted URL identity catches those duplicates.
  if (normalized.urlIdentity)
    identities.push({
      AND: [
        {
          targetSettings: {
            path: ['extensionCapture', 'urlIdentity', 'kind'],
            equals: normalized.urlIdentity.kind,
          },
        },
        {
          targetSettings: {
            path: ['extensionCapture', 'urlIdentity', 'value'],
            equals: normalized.urlIdentity.value,
          },
        },
      ],
    });
  // Match the previously persisted LinkedIn permalink tokens as well as the
  // canonical activity id, so another URL form reuses an older recording.
  if (
    platform === 'linkedin' &&
    normalized.urlIdentity &&
    DIGITS_ONLY_PATTERN.test(normalized.urlIdentity.value)
  ) {
    const activityId = normalized.urlIdentity.value;
    for (const valueFilter of [
      { equals: `urn:li:activity:${activityId}` },
      { string_contains: `activity-${activityId}-` },
    ]) {
      identities.push({
        AND: [
          {
            targetSettings: {
              path: ['extensionCapture', 'urlIdentity', 'kind'],
              equals: 'linkedin-activity',
            },
          },
          {
            targetSettings: {
              path: ['extensionCapture', 'urlIdentity', 'value'],
              ...valueFilter,
            },
          },
        ],
      });
    }
  }
  return identities;
}

export async function recordExternalPublicationWrite(
  prisma: PrismaService,
  input: ExtensionPublicationCaptureInput,
  scope: ExtensionPublicationCaptureScope,
  options?: PublicationCaptureOptions,
): Promise<ExtensionPublicationCaptureResult> {
  const capture = parseExtensionPublicationCaptureInput(input);
  if (
    !scope.organizationId?.trim() ||
    !scope.userId?.trim() ||
    !scope.brandId?.trim() ||
    scope.brandId !== capture.brandId
  ) {
    throw new ForbiddenException(
      'Reported publication requires its authenticated organization, user and matching brand',
    );
  }
  const normalized = normalizeExtensionPublication(capture);
  if (!toPrismaCredentialPlatform(capture.platform))
    throw new BadRequestException('Unsupported publication platform');
  return prisma.$transaction((tx) =>
    recordExternalPublicationInTransaction(
      tx,
      capture,
      scope,
      normalized,
      options,
    ),
  );
}

/**
 * Whether the publication answers somebody else. The extension reports it. For a
 * link X names who wrote the post it answers; without a name only its place in
 * the thread is known, and it stays a post.
 */
function isReplyToOthers(
  capture: ExtensionPublicationCaptureInput,
  options?: PublicationCaptureOptions,
): boolean {
  if (!options) return capture.publicationKind === 'reply';
  const repliedTo = options.thread?.repliedToAuthorId;
  return Boolean(repliedTo) && repliedTo !== capture.author?.externalId;
}

/**
 * Keeps a captured reply as a comment and never as a post. A pasted link proves
 * no authorship by itself, so without a matching account it is kept as observed,
 * outside the inbox. Null when the reply is a segment of the brand's own thread.
 */
async function recordCapturedReply(
  tx: Prisma.TransactionClient,
  capture: ExtensionPublicationCaptureInput,
  scope: ExtensionPublicationCaptureScope,
  normalized: NormalizedExtensionPublication,
  credentialId: string | null,
  options?: PublicationCaptureOptions,
): Promise<ExtensionPublicationCaptureResult | null> {
  const reply = { ...capture, publicationKind: 'reply' as const };
  const { comment, isThreadSegment } = await storeCapturedReply(
    tx,
    reply,
    scope,
    normalized,
    {
      credentialId,
      extensionCapture: buildCaptureRecord(reply, scope, normalized, options),
      options,
    },
  );
  if (isThreadSegment) return null;
  const stored =
    comment &&
    (await tx.socialMessage.findFirst({
      select: {
        credentialId: true,
        externalMessageId: true,
        id: true,
        metadata: true,
        platform: true,
        sourceUrl: true,
      },
      where: scopedWhere(scope.organizationId, { id: comment.id }),
    }));
  if (!stored)
    throw new ConflictException(
      'This reply was deleted in Messages, so it cannot be recorded again',
    );
  return extensionPublicationCaptureResult(
    {
      credentialId: stored.credentialId,
      externalId: stored.externalMessageId,
      id: stored.id,
      isComment: true,
      platform: stored.platform,
      source: 'extension',
      targetSettings: stored.metadata,
      url: stored.sourceUrl,
      visibility: observedPostVisibility(capture),
    },
    comment.isCreated,
  );
}

/**
 * Stores a captured reply as a comment. On X a reply to the brand's own post is
 * a thread segment: it stays a post, and `isThreadSegment` says so.
 */
export const storeCapturedReply = traced(
  'storeCapturedReply',
  async (
    tx: CommentStore,
    capture: ExtensionPublicationCaptureInput,
    scope: { brandId: string; organizationId: string; userId?: string | null },
    normalized: NormalizedExtensionPublication,
    known: {
      credentialId: string | null;
      /** Marks the comment as a captured publication for the insights. */
      extensionCapture?: Prisma.JsonObject;
      options?: PublicationCaptureOptions;
    },
  ): Promise<{
    comment: UpsertCommentResult | null;
    isThreadSegment: boolean;
  }> => {
    const { credentialId, options } = known;
    const { externalId } = normalized;
    if (!externalId) return { comment: null, isThreadSegment: false };
    const repliedToExternalId = options?.thread?.repliedToExternalId;
    const parent = readCapturedReplyParent(capture);
    const parentPost =
      parent || repliedToExternalId
        ? await tx.post.findFirst({
            select: CAPTURE_PARENT_SELECT,
            where: scopedWhere(scope.organizationId, {
              brandId: scope.brandId,
              OR: repliedToExternalId
                ? [{ externalId: repliedToExternalId }]
                : parent
                  ? publicationIdentities(capture.platform, parent)
                  : [],
              platform: capture.platform,
            }),
          })
        : null;
    const ownPostId =
      parentPost && !isCapturedReply(parentPost.targetSettings)
        ? parentPost.id
        : null;
    if (
      capture.platform === 'twitter' &&
      (parentPost
        ? await isInOwnThread(tx, scope, parentPost)
        : isUnderOwnPost(capture))
    )
      return { comment: null, isThreadSegment: true };

    const comment = await upsertComment(tx, {
      body: capture.description,
      brandId: scope.brandId,
      conversationExternalId: options?.thread?.conversationExternalId,
      credentialId,
      // Without a matching account nothing proves the brand wrote it, so a comment
      // the platform delivers to the inbox must still arrive.
      direction: credentialId
        ? SocialMessageDirection.OUTBOUND
        : SocialMessageDirection.OBSERVED,
      extensionCapture: known.extensionCapture,
      externalMessageId: externalId,
      externalParentMessageId: repliedToExternalId ?? parent?.externalId,
      organizationId: scope.organizationId,
      origin: options
        ? SocialMessageOrigin.NATIVE
        : SocialMessageOrigin.EXTENSION,
      platform: capture.platform,
      postId: ownPostId,
      publishedAt: new Date(capture.publicationDate),
      sender: {
        externalId: capture.author?.externalId,
        handle: capture.author?.handle,
      },
      sourceUrl: normalized.url,
      userId: scope.userId,
    });
    return { comment, isThreadSegment: false };
  },
);

/**
 * Whether an X reply answers a post of its own author that Genfeed never stored.
 * The parent link names that author, which is all there is to go by.
 */
function isUnderOwnPost(
  capture: Pick<ExtensionPublicationCaptureInput, 'author' | 'contextUrl'>,
): boolean {
  const handleOf = (value: string | undefined) =>
    value?.trim().replace(LEADING_AT_SIGN_PATTERN, '').toLowerCase();
  const author = handleOf(capture.author?.handle);
  if (!author || !capture.contextUrl) return false;
  return (
    handleOf(new URL(capture.contextUrl).pathname.split('/')[1]) === author
  );
}

/**
 * Whether an X post belongs to a thread the brand started. A segment can be
 * captured as a reply, so this follows what each post answers up to the first
 * one. A post tracked by its link counts only when a connected account wrote it.
 */
async function isInOwnThread(
  tx: Pick<CommentStore, 'post'>,
  scope: { brandId: string; organizationId: string },
  post: CaptureParent,
): Promise<boolean> {
  let current: CaptureParent | null = post;
  for (let depth = 0; current && depth < THREAD_DEPTH_LIMIT; depth++) {
    const above = readPostAbove(current);
    if (!above) {
      const capture = readStoredCapture(current.targetSettings);
      return (
        !isCapturedReply(current.targetSettings) &&
        (capture?.origin !== 'link' || Boolean(current.credentialId))
      );
    }
    current = await tx.post.findFirst({
      select: CAPTURE_PARENT_SELECT,
      where: scopedWhere(scope.organizationId, {
        ...above,
        brandId: scope.brandId,
        platform: 'twitter',
      }),
    });
  }
  return false;
}

/** What a stored X post answers, or null when nothing says it answers one. */
function readPostAbove(post: CaptureParent): Prisma.PostWhereInput | null {
  if (post.parentId) return { id: post.parentId };
  const capture = readStoredCapture(post.targetSettings);
  const thread = capture?.thread;
  if (isJsonObject(thread) && typeof thread.repliedToExternalId === 'string')
    return { externalId: thread.repliedToExternalId };
  if (
    capture?.publicationKind !== 'reply' ||
    typeof capture.contextUrl !== 'string'
  )
    return null;
  const parent = readCapturedReplyParent({
    contextUrl: capture.contextUrl,
    platform: 'twitter',
    publicationKind: 'reply',
  });
  return parent ? { OR: publicationIdentities('twitter', parent) } : null;
}

function readStoredCapture(
  settings: Prisma.JsonValue,
): Prisma.JsonObject | null {
  const capture = isJsonObject(settings)
    ? settings.extensionCapture
    : undefined;
  return isJsonObject(capture) ? capture : null;
}

/**
 * The post a captured reply is under. Off X the reply's own link names it; an X
 * reply link does not, so there the caller must have reported the parent link.
 */
function readCapturedReplyParent(
  capture: Pick<
    ExtensionPublicationCaptureInput,
    'contextUrl' | 'platform' | 'publicationKind' | 'url'
  >,
): NormalizedExtensionPublication | null {
  const url =
    capture.contextUrl ??
    (capture.platform === 'twitter' ? undefined : capture.url);
  if (capture.publicationKind !== 'reply' || !url) return null;
  const { externalId, urlIdentity } = normalizeExtensionPublication({
    platform: capture.platform,
    publicationKind: 'post',
    url,
  });
  return {
    contextUrl: null,
    // The link can carry the comment's own id; only the post in it counts.
    externalId: externalId ?? urlIdentity?.value ?? null,
    url: null,
    urlIdentity,
    urlKind: 'permalink',
  };
}

async function recordExternalPublicationInTransaction(
  tx: Prisma.TransactionClient,
  capture: ExtensionPublicationCaptureInput,
  scope: ExtensionPublicationCaptureScope,
  normalized: NormalizedExtensionPublication,
  options?: PublicationCaptureOptions,
): Promise<ExtensionPublicationCaptureResult> {
  const brand = await tx.brand.findFirst({
    where: {
      id: scope.brandId,
      organizationId: scope.organizationId,
      isDeleted: false,
    },
    select: { id: true },
  });
  if (!brand)
    throw new ForbiddenException(
      'Publication brand is unavailable in this organization',
    );
  const key = JSON.stringify([
    'extension-publication',
    scope.organizationId,
    scope.brandId,
    capture.platform,
  ]);
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))::text`;
  const identities = publicationIdentities(capture.platform, normalized);
  const existing = await tx.post.findMany({
    where: {
      organizationId: scope.organizationId,
      brandId: scope.brandId,
      platform: capture.platform,
      isDeleted: false,
      // A copied reply is its comment from then on.
      replacedByMessageId: null,
      OR: identities,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 2,
  });
  if (existing.length > 1)
    throw new ConflictException(
      'Multiple active publications match the reported identity',
    );
  if (existing.length === 1) {
    if (existing[0].targetExecutionState !== TargetExecutionState.PUBLISHED) {
      throw new ConflictException(
        'The reported identity belongs to a post in another lifecycle state',
      );
    }
    // Tracking a link again repairs a post recorded before its thread was
    // known: it moves under the post it replies to.
    const rootId = existing[0].parentId
      ? null
      : await findThreadRootId(tx, capture, scope, options);
    if (rootId && rootId !== existing[0].id) {
      const ownReplies = await tx.post.findMany({
        select: { id: true },
        take: THREAD_POST_LIMIT,
        where: scopedWhere(scope.organizationId, {
          isDeleted: false,
          parentId: existing[0].id,
        }),
      });
      await appendToThread(tx, scope.organizationId, rootId, [
        existing[0].id,
        ...ownReplies.map((reply) => reply.id),
      ]);
      await adoptThreadReplies(tx, capture, scope, existing[0], rootId);
      return extensionPublicationCaptureResult(existing[0], false);
    }
    // No head is recorded yet: keep the position the provider reported, so
    // this reply moves under its head once that is tracked.
    if (!rootId && !existing[0].parentId && options?.thread)
      await recordThreadMarkers(
        tx,
        scope.organizationId,
        existing[0],
        options.thread,
      );
    return extensionPublicationCaptureResult(existing[0], false);
  }
  const credentialId = await findCaptureCredentialId(tx, capture, scope);
  if (isReplyToOthers(capture, options)) {
    const reply = await recordCapturedReply(
      tx,
      capture,
      scope,
      normalized,
      credentialId,
      options,
    );
    if (reply) return reply;
  }
  const rootId = await findThreadRootId(tx, capture, scope, options);
  const data = buildCapturedPostData(
    capture,
    scope,
    normalized,
    credentialId,
    options,
  );
  const created = await tx.post.create({
    data: rootId ? { ...data, parentId: rootId } : data,
  });
  if (rootId)
    await appendToThread(tx, scope.organizationId, rootId, [created.id]);
  await adoptThreadReplies(tx, capture, scope, created, rootId ?? created.id);
  return extensionPublicationCaptureResult(created, true);
}

/**
 * The root post of the thread a captured X post belongs to, when that thread
 * is already recorded. The post it replies to wins; the conversation head is
 * the fallback for a reply to someone else's reply. A thread is one level deep:
 * every reply points at the root.
 */
async function findThreadRootId(
  tx: Prisma.TransactionClient,
  capture: ExtensionPublicationCaptureInput,
  scope: ExtensionPublicationCaptureScope,
  options?: PublicationCaptureOptions,
): Promise<string | null> {
  const candidates = [
    options?.thread?.repliedToExternalId,
    options?.thread?.conversationExternalId,
  ].filter((id): id is string => Boolean(id));
  for (const externalId of candidates) {
    const parent = await tx.post.findFirst({
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        externalId,
        isDeleted: false,
        platform: capture.platform,
      }),
      select: { id: true, parentId: true },
    });
    if (parent) return parent.parentId ?? parent.id;
  }
  return null;
}

/**
 * Stores where a recorded capture sits in its conversation, where
 * `adoptThreadReplies` looks for it. Only a post that carries an
 * `extensionCapture` record is touched: the capture filters read that record,
 * so a post published by Genfeed never gets a partial one.
 */
async function recordThreadMarkers(
  tx: Prisma.TransactionClient,
  organizationId: string,
  post: { id: string; targetSettings: Prisma.JsonValue },
  thread: NonNullable<PublicationCaptureOptions['thread']>,
): Promise<void> {
  const settings = post.targetSettings;
  if (!isJsonObject(settings)) return;
  const capture = settings.extensionCapture;
  if (!isJsonObject(capture)) return;
  const reported = Object.fromEntries(
    Object.entries(thread).filter(([, id]) => Boolean(id)),
  );
  const stored = isJsonObject(capture.thread) ? capture.thread : {};
  const merged = { ...stored, ...reported };
  // A head or a post outside any thread reports no ids: nothing to remember.
  if (
    Object.keys(reported).length === 0 ||
    JSON.stringify(merged) === JSON.stringify(stored)
  )
    return;
  await tx.post.update({
    data: {
      targetSettings: {
        ...settings,
        extensionCapture: { ...capture, thread: merged },
      },
    },
    where: scopedWhere(organizationId, { id: post.id }),
  });
}

function isJsonObject(
  value: Prisma.JsonValue | undefined,
): value is Prisma.JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Puts posts at the end of a thread, oldest publication first. */
async function appendToThread(
  tx: Prisma.TransactionClient,
  organizationId: string,
  rootId: string,
  postIds: readonly string[],
): Promise<void> {
  const [last, posts] = await Promise.all([
    tx.post.aggregate({
      _max: { order: true },
      where: scopedWhere(organizationId, {
        isDeleted: false,
        parentId: rootId,
      }),
    }),
    tx.post.findMany({
      orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
      where: scopedWhere(organizationId, { id: { in: [...postIds] } }),
    }),
  ]);
  let order = (last._max.order ?? 0) + 1;
  for (const post of posts) {
    await tx.post.update({
      data: { order, parentId: rootId },
      where: scopedWhere(organizationId, { id: post.id }),
    });
    order += 1;
  }
}

/**
 * Replies tracked before the post they answer: once that post is recorded
 * they move under its thread root, together with any replies of their own.
 */
async function adoptThreadReplies(
  tx: Prisma.TransactionClient,
  capture: ExtensionPublicationCaptureInput,
  scope: ExtensionPublicationCaptureScope,
  post: { externalId: string | null; id: string },
  rootId: string,
): Promise<void> {
  const externalId = post.externalId;
  if (!externalId) return;
  const marker = (key: 'conversationExternalId' | 'repliedToExternalId') => ({
    targetSettings: {
      equals: externalId,
      path: ['extensionCapture', 'thread', key],
    },
  });
  const orphans = await tx.post.findMany({
    select: { id: true },
    take: THREAD_POST_LIMIT,
    where: scopedWhere(scope.organizationId, {
      OR: [marker('repliedToExternalId'), marker('conversationExternalId')],
      brandId: scope.brandId,
      id: { not: rootId },
      isDeleted: false,
      parentId: null,
      platform: capture.platform,
    }),
  });
  if (orphans.length === 0) return;
  const orphanIds = orphans.map((orphan) => orphan.id);
  // Replies of an adopted post would otherwise sit two levels down.
  const nested = await tx.post.findMany({
    select: { id: true },
    take: THREAD_POST_LIMIT,
    where: scopedWhere(scope.organizationId, {
      isDeleted: false,
      parentId: { in: orphanIds },
    }),
  });
  await appendToThread(tx, scope.organizationId, rootId, [
    ...orphanIds,
    ...nested.map((child) => child.id),
  ]);
}

async function findCaptureCredentialId(
  tx: Prisma.TransactionClient,
  capture: ExtensionPublicationCaptureInput,
  scope: ExtensionPublicationCaptureScope,
): Promise<string | null> {
  let credentialId: string | null = null;
  const credentialPlatform = toPrismaCredentialPlatform(capture.platform);
  if (!credentialPlatform)
    throw new BadRequestException('Unsupported publication platform');
  const author = capture.author;
  const normalizeHandle = (handle: string | null | undefined) =>
    handle?.trim().replace(LEADING_AT_SIGN_PATTERN, '').toLowerCase() ?? '';
  if (author?.externalId || normalizeHandle(author?.handle)) {
    const credentials = await tx.credential.findMany({
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        platform: credentialPlatform,
        isDeleted: false,
        isConnected: true,
        ...(author?.externalId ? { externalId: author.externalId } : {}),
      }),
      select: {
        id: true,
        externalId: true,
        externalHandle: true,
        username: true,
        isConnected: true,
      },
    });
    const matches = credentials.filter((credential) =>
      extensionPublicationAuthorMatchesCredential(author, credential),
    );
    if (matches.length === 1) credentialId = matches[0].id;
  }
  return credentialId;
}

function observedPostVisibility(
  capture: ExtensionPublicationCaptureInput,
): PostVisibility | null {
  switch (
    resolveExtensionPublicationObservedVisibility(capture.observedVisibility)
  ) {
    case 'public':
      return PostVisibility.PUBLIC;
    case 'private':
      return PostVisibility.PRIVATE;
    case 'unlisted':
      return PostVisibility.UNLISTED;
    default:
      return null;
  }
}

/** What was reported about the publication, kept with the post or comment. */
function buildCaptureRecord(
  capture: ExtensionPublicationCaptureInput,
  scope: ExtensionPublicationCaptureScope,
  normalized: NormalizedExtensionPublication,
  options?: PublicationCaptureOptions,
): Prisma.JsonObject {
  return {
    version: 1,
    ...(options ? { origin: options.origin } : {}),
    observedByUserId: scope.userId,
    observedAt: new Date().toISOString(),
    publicationDate: capture.publicationDate,
    publicationKind: capture.publicationKind,
    urlKind: normalized.urlKind,
    contextUrl: normalized.contextUrl,
    urlIdentity: normalized.urlIdentity ? { ...normalized.urlIdentity } : null,
    author: capture.author ? { ...capture.author } : null,
    ...(options?.thread ? { thread: { ...options.thread } } : {}),
    evidence:
      options?.origin === 'source-post'
        ? 'provider-read'
        : options?.origin === 'link'
          ? capture.platform === 'linkedin'
            ? 'url-reported-publication'
            : 'provider-read'
          : 'client-reported-publication',
    observedVisibility: resolveExtensionPublicationObservedVisibility(
      capture.observedVisibility,
    ),
  };
}

function buildCapturedPostData(
  capture: ExtensionPublicationCaptureInput,
  scope: ExtensionPublicationCaptureScope,
  normalized: NormalizedExtensionPublication,
  credentialId: string | null,
  options?: PublicationCaptureOptions,
): Prisma.PostUncheckedCreateInput {
  const availability =
    options?.origin === 'link' && capture.platform === 'linkedin'
      ? 'api-access-required'
      : extensionPublicationAnalyticsAvailability(
          normalized.externalId,
          credentialId,
          capture.platform,
          capture.publicationKind,
          normalized.urlIdentity,
        );
  const visibility = observedPostVisibility(capture);
  return {
    userId: scope.userId,
    organizationId: scope.organizationId,
    brandId: scope.brandId,
    platform: capture.platform,
    credentialId,
    description: capture.description,
    label:
      capture.description.slice(0, 80) ||
      (options ? 'Imported post' : 'Captured publication'),
    category: PostCategory.TEXT,
    source: 'extension',
    externalId: normalized.externalId,
    url: normalized.url,
    publicationDate: new Date(capture.publicationDate),
    publishedAt: new Date(capture.publicationDate),
    targetExecutionState: TargetExecutionState.PUBLISHED,
    visibility,
    status: projectLegacyPostStatus(
      TargetExecutionState.PUBLISHED,
      visibility ?? PostVisibility.PUBLIC,
    ),
    isDeleted: false,
    targetSettings: {
      extensionCapture: {
        ...buildCaptureRecord(capture, scope, normalized, options),
        // Only a segment of the brand's own thread gets here as a reply.
        ...(capture.publicationKind === 'reply'
          ? { isThreadSegment: true }
          : {}),
      },
    },
    isAnalyticsEnabled: availability === 'eligible',
    analyticsCollectionState: 'unavailable',
    analyticsNextCollectAt: new Date(),
    analyticsCollectionError:
      extensionPublicationAnalyticsError(availability) ?? Prisma.DbNull,
  };
}
