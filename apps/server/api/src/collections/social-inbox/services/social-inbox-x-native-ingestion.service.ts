import { setTimeout as pause } from 'node:timers/promises';
import { sameAccountWhere } from '@api/collections/credentials/utils/same-account.util';
import {
  planXCommentSync,
  readXCommentSync,
  remainingWindow,
  searchableUntil,
  writeXCommentSync,
  type XCommentSync,
  type XCommentWindow,
} from '@api/collections/social-inbox/services/ingestion/x-native-comment-windows';
import {
  type ConnectedCredential,
  ingestXReplies,
} from '@api/collections/social-inbox/services/ingestion/x-reply-ingestion';
import type {
  SocialInboxScope,
  XReplyTargetPost,
} from '@api/collections/social-inbox/services/social-inbox.types';
import { SocialInboxIngestionService } from '@api/collections/social-inbox/services/social-inbox-ingestion.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { CacheService } from '@api/services/cache/cache.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  Platform,
  SocialSourceType,
  SourcePostKind,
} from '@genfeedai/contracts';
import { CredentialPlatform as PrismaCredentialPlatform } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable } from '@nestjs/common';

/** X's price per post read, and per author returned with it if it bills those. */
const X_POST_READ_USD = 0.005;
const X_USER_READ_USD = 0.01;
const MAX_READ_USD = X_POST_READ_USD + X_USER_READ_USD;

const SYNC_POST_LIMIT = 20;
const SYNC_REQUEST_LIMIT = 3;
const PAGE_SIZE = 100;
const X_MIN_PAGE_SIZE = 10;

const BACKFILL_DAYS = 30;
const BACKFILL_POST_LIMIT = 500;
const BACKFILL_REQUEST_LIMIT = 10;
/** One search takes 1,024 characters: 25 conversations. */
const POSTS_PER_SEARCH = 25;
/** The full archive answers one request a second. */
const ARCHIVE_PAUSE_MS = 1_100;
const LOCK_SECONDS = 300;

interface IngestCounts {
  conversationsCreated: number;
  messagesCreated: number;
}

type NativePost = XReplyTargetPost & {
  externalId: string;
  publishedAt: Date;
  replyCount: number;
};

export interface XCommentBackfillResult extends IngestCounts {
  /** What the comments X last counted on these posts cost to read. */
  estimate: { maxUsd: number; minUsd: number; replies: number };
  isComplete: boolean;
  isDryRun: boolean;
  posts: number;
  /** Most this call can have cost. */
  spentUsd: number;
}

/**
 * Comments on posts the brand published on X itself, which Genfeed only
 * collected. X charges for every reply it returns, so one search covers all the
 * posts of an account and each reply is read once: the stored window says how
 * far, and is saved after every page.
 */
@Traced()
@Injectable()
export class SocialInboxXNativeIngestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ingestionService: SocialInboxIngestionService,
    private readonly twitterService: TwitterService,
    private readonly cacheService: CacheService,
  ) {}

  /**
   * New comments since the last sync. The first sync of an account reads
   * nothing: it marks where reading starts, so no old comment is paid for,
   * counted as unread or answered by a workflow.
   */
  async ingestNativeXComments(
    scope: SocialInboxScope,
    options: { credentialId?: string } = {},
  ): Promise<IngestCounts> {
    const counts = { conversationsCreated: 0, messagesCreated: 0 };
    const credentials = await this.ingestionService.findConnectedCredentials(
      scope,
      PrismaCredentialPlatform.TWITTER,
      options.credentialId,
    );
    for (const credential of credentials) {
      await this.withSource(credential, scope, async (sourceId, stored) => {
        const now = new Date();
        const sync = stored ?? startSync(now);
        if (!stored) return this.save(scope, sourceId, sync);
        const posts = await this.findNativePosts(
          credential,
          scope,
          SYNC_POST_LIMIT,
        );
        let requests = SYNC_REQUEST_LIMIT;
        const drain = async () => {
          while (sync.windows.length > 0 && requests > 0) {
            requests--;
            const [window] = sync.windows;
            const read = await this.readPage(
              credential,
              scope,
              window,
              PAGE_SIZE,
              counts,
              false,
            );
            sync.windows = [...toList(read.rest), ...sync.windows.slice(1)];
            await this.save(scope, sourceId, sync);
          }
        };
        await drain();
        if (sync.windows.length > 0) return;
        Object.assign(sync, planXCommentSync(sync, posts, now));
        // Saved before the first read: a failure leaves the windows to retry.
        await this.save(scope, sourceId, sync);
        await drain();
      });
    }
    return counts;
  }

  /**
   * Up to thirty days of comments written before the first sync. Only an
   * operator starts it. It stops before it could cost more than `maxUsd`; the
   * next call goes on from there.
   */
  async backfillNativeXComments(
    organizationId: string,
    credentialId: string,
    options: { isDryRun: boolean; maxUsd: number },
  ): Promise<XCommentBackfillResult> {
    const scope = { organizationId };
    const [credential] = await this.ingestionService.findConnectedCredentials(
      scope,
      PrismaCredentialPlatform.TWITTER,
      credentialId,
    );
    if (!credential) throw new NotFoundException('X account', credentialId);
    const now = new Date();
    const since = new Date(now.getTime() - BACKFILL_DAYS * 24 * 60 * 60 * 1000);
    const posts = await this.findNativePosts(
      credential,
      scope,
      BACKFILL_POST_LIMIT,
      since,
    );
    const replies = posts.reduce((sum, post) => sum + post.replyCount, 0);
    const result: XCommentBackfillResult = {
      conversationsCreated: 0,
      estimate: {
        maxUsd: toUsd(replies * MAX_READ_USD),
        minUsd: toUsd(replies * X_POST_READ_USD),
        replies,
      },
      isComplete: false,
      isDryRun: options.isDryRun,
      messagesCreated: 0,
      posts: posts.length,
      spentUsd: 0,
    };
    if (options.isDryRun) return result;

    const isRun = await this.withSource(
      credential,
      scope,
      async (sourceId, stored) => {
        const sync = stored ?? startSync(now);
        const backfill = sync.backfill ?? {
          spentUsd: 0,
          windows: planBackfill(posts, since, sync.activatedAt),
        };
        sync.backfill = backfill;
        await this.save(scope, sourceId, sync);

        const before = backfill.spentUsd;
        let spent = 0;
        for (
          let request = 0;
          request < BACKFILL_REQUEST_LIMIT && backfill.windows.length > 0;
          request++
        ) {
          const size = Math.min(
            PAGE_SIZE,
            Math.floor((options.maxUsd - spent) / MAX_READ_USD + 1e-9),
          );
          if (size < X_MIN_PAGE_SIZE) break;
          if (request > 0) await pause(ARCHIVE_PAUSE_MS);
          const [window] = backfill.windows;
          const read = await this.readPage(
            credential,
            scope,
            window,
            size,
            result,
            true,
          );
          spent += read.maxUsd;
          backfill.spentUsd = toUsd(before + spent);
          backfill.windows = [
            ...toList(read.rest),
            ...backfill.windows.slice(1),
          ];
          await this.save(scope, sourceId, sync);
        }
        result.spentUsd = toUsd(spent);
        result.isComplete = backfill.windows.length === 0;
      },
    );
    if (!isRun)
      throw new ConflictException(
        'The comments of this account are being read, or its posts were never collected',
      );
    return result;
  }

  private async readPage(
    credential: ConnectedCredential,
    scope: SocialInboxScope,
    window: XCommentWindow,
    limit: number,
    counts: IngestCounts,
    isBackfill: boolean,
  ): Promise<{ maxUsd: number; rest: XCommentWindow | null }> {
    const brandId = credential.brandId as string;
    const page = await this.ingestionService.pollProvider(
      Platform.TWITTER,
      window.to,
      () =>
        this.twitterService.listConversationReplies(
          scope.organizationId,
          brandId,
          {
            conversationIds: window.postIds,
            from: new Date(window.from),
            limit,
            to: new Date(window.to),
          },
          credential.id,
        ),
    );
    const posts = await this.toTargetPosts(
      credential,
      scope,
      {
        externalId: {
          in: [...new Set(page.tweets.map((tweet) => tweet.conversationId))],
        },
      },
      BACKFILL_POST_LIMIT,
    );
    const postsById = new Map(posts.map((post) => [post.externalId, post]));
    const replies = page.tweets.flatMap((reply) => {
      const post = postsById.get(reply.conversationId);
      return post ? [{ post, reply }] : [];
    });
    await ingestXReplies(
      credential,
      scope,
      replies,
      counts,
      this.ingestionService.replyPorts,
      isBackfill,
    );
    // Mentions open a thread without knowing the post it is under.
    for (const post of new Set(replies.map((reply) => reply.post)))
      await this.prisma.socialConversation.updateMany({
        data: { sourcePostId: post.id },
        where: scopedWhere(scope.organizationId, {
          brandId,
          externalConversationId: post.externalId,
          platform: Platform.TWITTER,
          postId: null,
          sourcePostId: null,
        }),
      });
    return {
      maxUsd:
        page.billedPosts * X_POST_READ_USD + page.billedUsers * X_USER_READ_USD,
      rest: remainingWindow(window, page),
    };
  }

  /** The account's newest posts that are not Genfeed posts as well. */
  private async findNativePosts(
    credential: ConnectedCredential,
    scope: SocialInboxScope,
    limit: number,
    since?: Date,
  ): Promise<NativePost[]> {
    const native = await this.toTargetPosts(
      credential,
      scope,
      {
        kind: { in: [SourcePostKind.POST, SourcePostKind.QUOTE] },
        publishedAt: since ? { gte: since } : { not: null },
      },
      // Twice as many: some of them are published from Genfeed.
      limit * 2,
    );
    const published = await this.prisma.post.findMany({
      distinct: ['externalId'],
      select: { externalId: true },
      take: native.length,
      where: scopedWhere(scope.organizationId, {
        brandId: credential.brandId ?? undefined,
        externalId: { in: native.map((post) => post.externalId) },
        platform: Platform.TWITTER,
      }),
    });
    const genfeedIds = new Set(published.map((post) => post.externalId));
    return native
      .filter((post) => !genfeedIds.has(post.externalId))
      .slice(0, limit);
  }

  private async toTargetPosts(
    credential: ConnectedCredential,
    scope: SocialInboxScope,
    where: Parameters<PrismaService['sourcePost']['findMany']>[0] extends
      | { where?: infer W }
      | undefined
      ? W
      : never,
    limit: number,
  ): Promise<NativePost[]> {
    const rows = await this.prisma.sourcePost.findMany({
      orderBy: { publishedAt: 'desc' },
      select: {
        brandId: true,
        externalId: true,
        id: true,
        metrics: true,
        publishedAt: true,
        sourceUrl: true,
        text: true,
      },
      take: limit,
      where: scopedWhere(scope.organizationId, {
        ...where,
        brandId: credential.brandId ?? undefined,
        platform: Platform.TWITTER,
        source: {
          is: {
            ...sameAccountWhere(credential),
            isDeleted: false,
            sourceType: SocialSourceType.OWN_ACCOUNT,
          },
        },
      }),
    });
    return rows.map((row) => {
      const { comments } = readRecord(row.metrics);
      return {
        brandId: row.brandId,
        description: row.text ?? '',
        externalId: row.externalId,
        id: row.id,
        isNative: true,
        label: null,
        publishedAt: row.publishedAt ?? new Date(0),
        replyCount: typeof comments === 'number' ? comments : 0,
        url: row.sourceUrl,
      };
    });
  }

  /**
   * Runs with the stored sync of the account's collected posts, one reader at a
   * time: two would pay for the same replies. False when nothing ran.
   */
  private async withSource(
    credential: ConnectedCredential,
    scope: SocialInboxScope,
    run: (sourceId: string, sync: XCommentSync | null) => Promise<void>,
  ): Promise<boolean> {
    if (!credential.brandId || !credential.externalId) return false;
    const where = scopedWhere(scope.organizationId, {
      ...sameAccountWhere(credential),
      brandId: credential.brandId,
      platform: Platform.TWITTER,
      sourceType: SocialSourceType.OWN_ACCOUNT,
    });
    const source = await this.prisma.socialSource.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
      where,
    });
    if (!source) return false;
    const lock = `x-native-comments:${source.id}`;
    if (!(await this.cacheService.acquireLock(lock, LOCK_SECONDS)))
      return false;
    try {
      const current = await this.prisma.socialSource.findFirst({
        select: { commentSync: true },
        where: scopedWhere(scope.organizationId, { id: source.id }),
      });
      if (!current) return false;
      await run(source.id, readXCommentSync(current.commentSync));
      return true;
    } finally {
      await this.cacheService.releaseLock(lock);
    }
  }

  private async save(
    scope: SocialInboxScope,
    sourceId: string,
    sync: XCommentSync,
  ): Promise<void> {
    await this.prisma.socialSource.updateMany({
      data: { commentSync: writeXCommentSync(sync) },
      where: scopedWhere(scope.organizationId, { id: sourceId }),
    });
  }
}

function startSync(now: Date): XCommentSync {
  const at = searchableUntil(now).toISOString();
  return { activatedAt: at, postIds: [], readThrough: at, windows: [] };
}

function planBackfill(
  posts: readonly NativePost[],
  since: Date,
  to: string,
): XCommentWindow[] {
  const from = new Date(Math.ceil(since.getTime() / 1000) * 1000).toISOString();
  const windows: XCommentWindow[] = [];
  if (from >= to) return windows;
  for (let index = 0; index < posts.length; index += POSTS_PER_SEARCH)
    windows.push({
      from,
      postIds: posts
        .slice(index, index + POSTS_PER_SEARCH)
        .map((post) => post.externalId),
      to,
    });
  return windows;
}

function toList<T>(value: T | null): T[] {
  return value === null ? [] : [value];
}

function toUsd(value: number): number {
  return Math.round(value * 1000) / 1000;
}
