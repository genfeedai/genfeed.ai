import { createHash } from 'node:crypto';
import {
  assertPlatformAvailable,
  hiddenYoutubeWhere,
  isYoutubeHiddenFrom,
} from '@api/action-origin/youtube-app-only.policy';
import { withoutCollectedSource } from '@api/collections/social-inbox/services/comments/comment-metadata.util';
import {
  reactivateCollectedRow,
  recordCollectedReply,
} from '@api/collections/source-posts/services/collected-comment.util';
import {
  countCollectedReplies,
  findCollectedReplies,
  findFeedItem,
  mergeNewest,
  NOT_REPLACED,
} from '@api/collections/source-posts/services/collected-replies/collected-reply.read';
import { toSourcePostColumns } from '@api/collections/source-posts/services/source-post-columns.util';
import {
  type SystemWorkflowActionRequest,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import type {
  TimelineCollectedPost,
  TimelineScope,
} from '@api/services/social-timeline/social-timeline.types';
import {
  classifyTimelineError,
  SocialTimelineProviderService,
  timelineCapability,
} from '@api/services/social-timeline/social-timeline-provider.service';
import {
  buildSocialTimelineActionWorkflow,
  SOCIAL_TIMELINE_ACTION_ID,
  SOCIAL_TIMELINE_WORKFLOW_ID,
} from '@api/services/social-timeline/social-timeline-workflow-definition';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ConnectedTimelineSyncStatus,
  CredentialPlatform,
  fromPrismaCredentialPlatform,
  SocialSourceType,
  SourcePostKind,
  SourcePostNativeActionStatus,
  toPrismaCredentialPlatform,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type {
  ISourcePost,
  SocialTimelineResponse,
  SourcePostNativeActionInput,
  SourcePostNativeActionResult,
} from '@genfeedai/contracts/interfaces';
import type { Prisma, SourcePostNativeAction } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';

/** How many items of one account the following feed shows. */
const FEED_LENGTH = 100;

@Traced()
@Injectable()
export class SocialTimelineService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly provider: SocialTimelineProviderService,
    private readonly workflows: SystemWorkflowRunnerService,
  ) {}

  onModuleInit(): void {
    this.workflows.registerWorkflow(buildSocialTimelineActionWorkflow());
    this.workflows.registerAction(SOCIAL_TIMELINE_ACTION_ID, (request) =>
      this.runNativeAction(request),
    );
  }

  private runNativeAction(
    request: SystemWorkflowActionRequest,
  ): Promise<SourcePostNativeActionResult> {
    const input = readRecord(request.input.request);
    const required = (key: string): string => {
      const value = input[key];
      if (typeof value !== 'string' || !value)
        throw new BadRequestException(`Missing ${key}.`);
      return value;
    };
    if (
      required('organizationId') !== request.context.organizationId ||
      required('userId') !== request.context.userId
    )
      throw new BadRequestException(
        'The action scope does not match this workflow.',
      );
    const action = (
      ['like', 'reply', 'repost', 'quote', 'comment'] as const
    ).find((value) => value === input.action);
    if (!action) throw new BadRequestException('Invalid native action.');
    return this.actNative(
      {
        organizationId: request.context.organizationId,
        userId: request.context.userId,
        brandId: required('brandId'),
      },
      required('postId'),
      {
        action,
        credentialId: required('credentialId'),
        idempotencyKey: required('idempotencyKey'),
        text: typeof input.text === 'string' ? input.text : undefined,
      },
    );
  }

  async read(scope: TimelineScope): Promise<SocialTimelineResponse> {
    const [credentials, sources] = await Promise.all([
      this.prisma.credential.findMany({
        where: scopedWhere(scope.organizationId, {
          brandId: scope.brandId,
          ...hiddenYoutubeWhere('YOUTUBE'),
        }),
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.socialSource.findMany({
        where: scopedWhere(scope.organizationId, {
          brandId: scope.brandId,
          sourceType: SocialSourceType.TIMELINE,
          isActive: true,
        }),
        include: {
          posts: {
            where: scopedWhere(scope.organizationId, {
              ...NOT_REPLACED,
              brandId: scope.brandId,
            }),
            orderBy: { publishedAt: 'desc' },
            take: FEED_LENGTH,
          },
        },
      }),
    ]);
    const feeds = new Map(
      await Promise.all(
        sources.map(async ({ id, posts }) => {
          const replies = await findCollectedReplies(
            this.prisma,
            scope.organizationId,
            { brandId: scope.brandId, sourceIds: [id] },
            FEED_LENGTH,
          );
          const window = { skip: 0, take: FEED_LENGTH };
          return [id, mergeNewest(posts, replies, window)] as const;
        }),
      ),
    );
    return {
      accounts: credentials.flatMap((credential) => {
        const platform = fromPrismaCredentialPlatform(credential.platform);
        // Research and generation credentials are not social feed connections.
        if (
          !platform ||
          ![
            'twitter',
            'youtube',
            'instagram',
            'tiktok',
            'linkedin',
            'facebook',
            'threads',
            'reddit',
            'pinterest',
            'bluesky',
            'mastodon',
          ].includes(platform)
        )
          return [];
        const source = sources.find(
          (item) => item.credentialId === credential.id,
        );
        const capability = timelineCapability(
          platform,
          credential.grantedScopesCapturedAt
            ? credential.grantedScopes
            : undefined,
        );
        const status =
          capability.kind === 'unsupported'
            ? 'unsupported'
            : (source?.lastSyncStatus ??
              ConnectedTimelineSyncStatus.NOT_SYNCED);
        return [
          {
            ...capability,
            credentialId: credential.id,
            platform,
            label:
              credential.externalName ||
              credential.externalHandle ||
              credential.label ||
              platform,
            avatarUrl: credential.externalAvatar,
            sourceId: source?.id,
            status: credential.isConnected
              ? this.readStatus(status)
              : 'reconnect',
            message: !credential.isConnected
              ? 'Reconnect this account to restore access.'
              : source?.lastSyncError || capability.message,
            lastSyncedAt: source?.lastSyncedAt?.toISOString() ?? null,
            posts:
              (source ? feeds.get(source.id) : undefined)?.map(
                (post): ISourcePost => ({
                  ...post,
                  metrics: post.metrics as ISourcePost['metrics'],
                  raw: readRecord(post.raw),
                  publishedAt: post.publishedAt?.toISOString() ?? null,
                  collectedAt: post.collectedAt.toISOString(),
                  createdAt: post.createdAt.toISOString(),
                  updatedAt: post.updatedAt.toISOString(),
                }),
              ) ?? [],
          },
        ];
      }),
    };
  }

  private readStatus(
    value: string,
  ): SocialTimelineResponse['accounts'][number]['status'] {
    const statuses: SocialTimelineResponse['accounts'][number]['status'][] = [
      'refreshing',
      'ready',
      'empty',
      'not_synced',
      'unsupported',
      'reconnect',
      'access_required',
      'budget_blocked',
      'rate_limited',
      'failed',
    ];
    return statuses.find((status) => status === value) ?? 'failed';
  }

  async refresh(
    scope: TimelineScope,
    credentialId?: string,
  ): Promise<SocialTimelineResponse> {
    const credentials = await this.prisma.credential.findMany({
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        isConnected: true,
        ...(credentialId
          ? { id: credentialId }
          : {
              platform: {
                in: [
                  toPrismaCredentialPlatform(CredentialPlatform.TWITTER),
                  ...(isYoutubeHiddenFrom()
                    ? []
                    : [toPrismaCredentialPlatform(CredentialPlatform.YOUTUBE)]),
                ].filter(
                  (value): value is NonNullable<typeof value> =>
                    value !== undefined,
                ),
              },
            }),
      }),
      take: 20,
      select: {
        externalHandle: true,
        externalName: true,
        id: true,
        platform: true,
      },
    });
    if (credentialId && !credentials.length)
      throw new NotFoundException({ message: 'Connected account not found.' });
    for (const credential of credentials) {
      assertPlatformAvailable(credential.platform);
    }
    const supportedCredentials = credentials.flatMap((credential) => {
      const platform = fromPrismaCredentialPlatform(credential.platform);
      if (!platform || timelineCapability(platform).kind === 'unsupported')
        return [];
      return [{ credential, platform }];
    });
    const existingSources = supportedCredentials.length
      ? await this.prisma.socialSource.findMany({
          where: scopedWhere(scope.organizationId, {
            brandId: scope.brandId,
            credentialId: {
              in: supportedCredentials.map(({ credential }) => credential.id),
            },
            sourceType: SocialSourceType.TIMELINE,
          }),
          take: supportedCredentials.length,
        })
      : [];
    const sourceByCredentialId = new Map<
      string,
      (typeof existingSources)[number]
    >();
    for (const existing of existingSources) {
      if (
        existing.credentialId &&
        !sourceByCredentialId.has(existing.credentialId)
      ) {
        sourceByCredentialId.set(existing.credentialId, existing);
      }
    }
    for (const { credential, platform } of supportedCredentials) {
      const handle = `timeline:${credential.id}`;
      let source = sourceByCredentialId.get(credential.id) ?? null;
      if (!source) {
        try {
          source = await this.prisma.socialSource.create({
            data: {
              ...scope,
              credentialId: credential.id,
              platform,
              sourceType: SocialSourceType.TIMELINE,
              handle,
              displayName: credential.externalName || credential.externalHandle,
              metadata: { provenance: 'native-following' },
            },
          });
        } catch (error: unknown) {
          if (readRecord(error).code !== 'P2002') throw error;
          source = await this.prisma.socialSource.findFirst({
            where: scopedWhere(scope.organizationId, {
              brandId: scope.brandId,
              credentialId: credential.id,
              sourceType: SocialSourceType.TIMELINE,
            }),
          });
          if (!source) throw error;
        }
      }
      const resolvedSource = source;
      // Reserve a single refresh per account; concurrent refreshes return saved data.
      const claimed = await this.prisma.socialSource.updateMany({
        where: scopedWhere(scope.organizationId, {
          id: resolvedSource.id,
          brandId: scope.brandId,
          OR: [
            { lastSyncStatus: null },
            { lastSyncStatus: { not: ConnectedTimelineSyncStatus.REFRESHING } },
            { updatedAt: { lt: new Date(Date.now() - 10 * 60000) } },
          ],
        }),
        data: { lastSyncStatus: ConnectedTimelineSyncStatus.REFRESHING },
      });
      if (!claimed.count) continue;
      try {
        const posts = await this.provider.collect(
          scope,
          credential.id,
          platform,
        );
        await this.saveSnapshot(scope, resolvedSource.id, credential.id, posts);
      } catch (error: unknown) {
        const failure = classifyTimelineError(error);
        await this.prisma.socialSource.updateMany({
          where: scopedWhere(scope.organizationId, {
            brandId: scope.brandId,
            id: resolvedSource.id,
          }),
          data: {
            lastSyncStatus: failure.status,
            lastSyncError: failure.message,
          },
        });
      }
    }
    return this.read(scope);
  }

  private async saveSnapshot(
    scope: TimelineScope,
    sourceId: string,
    credentialId: string,
    posts: TimelineCollectedPost[],
  ): Promise<void> {
    const columns = posts.map((post) => ({
      columns: toSourcePostColumns({ ...post, raw: post.raw }),
      post,
    }));
    const isReply = (item: (typeof columns)[number]) =>
      item.columns.kind === SourcePostKind.REPLY;
    await this.prisma.$transaction(
      async (tx) => {
        for (const item of columns) {
          if (isReply(item)) continue;
          const { post } = item;
          const data = {
            ...post,
            ...item.columns,
            userId: scope.userId,
            publishedAt: post.publishedAt ? new Date(post.publishedAt) : null,
            collectedAt: new Date(),
            metrics: (post.metrics ?? {}) as Prisma.InputJsonValue,
            raw: {
              ...post.raw,
              provenance: 'native-following',
              credentialId: credentialId,
            },
          };
          // tenant-scope-ignore: source is resolved and reserved within the selected tenant; unique identity reactivates its own tombstone.
          const saved = await tx.sourcePost.upsert({
            where: {
              sourceId_externalId: {
                sourceId: sourceId,
                externalId: post.externalId,
              },
            },
            create: {
              ...data,
              organizationId: scope.organizationId,
              brandId: scope.brandId,
              sourceId: sourceId,
            },
            update: data,
          });
          await reactivateCollectedRow(tx, saved);
        }
        await tx.sourcePost.updateMany({
          where: scopedWhere(scope.organizationId, {
            brandId: scope.brandId,
            sourceId: sourceId,
            externalId: { notIn: posts.map((post) => post.externalId) },
          }),
          data: { isDeleted: true },
        });
        await tx.socialSource.updateMany({
          where: scopedWhere(scope.organizationId, {
            brandId: scope.brandId,
            id: sourceId,
          }),
          data: {
            lastSyncedAt: new Date(),
            lastSyncStatus: posts.length
              ? ConnectedTimelineSyncStatus.READY
              : ConnectedTimelineSyncStatus.EMPTY,
            lastSyncError: null,
          },
        });
      },
      { timeout: 30000 },
    );
    // The feed shows the latest snapshot: a reply no longer in it leaves the
    // feed, and stays a comment.
    await this.dropRepliesNotIn(
      scope,
      sourceId,
      posts.map((post) => post.externalId),
    );
    for (const { post } of columns.filter(isReply)) {
      await recordCollectedReply(this.prisma, {
        brandId: scope.brandId,
        isOwnAccount: false,
        organizationId: scope.organizationId,
        post: {
          ...post,
          collectedAt: new Date(),
          publishedAt: post.publishedAt ? new Date(post.publishedAt) : null,
          raw: post.raw,
        },
        sourceId,
      });
    }
  }

  private async dropRepliesNotIn(
    scope: TimelineScope,
    sourceId: string,
    externalIds: string[],
  ): Promise<void> {
    const inFeed = { brandId: scope.brandId, sourceIds: [sourceId] };
    const shown = await findCollectedReplies(
      this.prisma,
      scope.organizationId,
      inFeed,
      await countCollectedReplies(this.prisma, scope.organizationId, inFeed),
    );
    const gone = shown.filter(
      (reply) => !externalIds.includes(reply.externalId),
    );
    if (gone.length === 0) return;
    const comments = await this.prisma.socialMessage.findMany({
      select: { id: true, metadata: true },
      take: gone.length,
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        id: { in: gone.map((reply) => reply.id) },
      }),
    });
    for (const comment of comments) {
      await this.prisma.socialMessage.updateMany({
        data: { metadata: withoutCollectedSource(comment.metadata, sourceId) },
        where: scopedWhere(scope.organizationId, {
          brandId: scope.brandId,
          id: comment.id,
        }),
      });
    }
  }

  async act(
    scope: TimelineScope,
    postId: string,
    input: SourcePostNativeActionInput,
  ): Promise<SourcePostNativeActionResult> {
    const target = await findFeedItem(
      this.prisma,
      scope.organizationId,
      postId,
      scope.brandId,
    );
    if (target) assertPlatformAvailable(target.item.platform);
    const { result } =
      await this.workflows.runWorkflow<SourcePostNativeActionResult>({
        canonicalId: SOCIAL_TIMELINE_WORKFLOW_ID,
        actionType: SOCIAL_TIMELINE_WORKFLOW_ID,
        organizationId: scope.organizationId,
        userId: scope.userId,
        source: 'SocialTimelineService.act',
        trigger: WorkflowExecutionTrigger.API,
        inputValues: {
          request: {
            ...scope,
            postId,
            action: input.action,
            credentialId: input.credentialId,
            idempotencyKey: input.idempotencyKey,
            ...(input.text !== undefined ? { text: input.text } : {}),
          },
        },
      });
    return result;
  }

  private actionReceipt(
    receipt: SourcePostNativeAction,
  ): SourcePostNativeActionResult {
    return {
      id: receipt.id,
      status:
        receipt.status === SourcePostNativeActionStatus.COMPLETED
          ? 'completed'
          : receipt.status === SourcePostNativeActionStatus.UNCERTAIN
            ? 'uncertain'
            : receipt.status === SourcePostNativeActionStatus.FAILED
              ? 'failed'
              : 'pending',
      externalId: receipt.externalId,
      message: receipt.message,
    };
  }

  private async actNative(
    scope: TimelineScope,
    postId: string,
    input: SourcePostNativeActionInput,
  ): Promise<SourcePostNativeActionResult> {
    const text = input.text?.trim();
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          postId,
          credentialId: input.credentialId,
          action: input.action,
          text: text ?? null,
        }),
      )
      .digest('hex');
    const saved = await this.prisma.sourcePostNativeAction.findFirst({
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        idempotencyKey: input.idempotencyKey,
      }),
    });
    if (saved) {
      if (saved.requestHash !== requestHash)
        throw new ConflictException(
          'This action key was already used for another request.',
        );
      return this.actionReceipt(saved);
    }
    const target = await findFeedItem(
      this.prisma,
      scope.organizationId,
      postId,
      scope.brandId,
    );
    if (!target) throw new NotFoundException({ message: 'Post not found.' });
    const post = target.item;
    assertPlatformAvailable(post.platform);
    if (!timelineCapability(post.platform).actions.includes(input.action))
      throw new BadRequestException(
        'This platform does not support this action.',
      );
    const credential = await this.prisma.credential.findFirst({
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        id: input.credentialId,
        platform: toPrismaCredentialPlatform(post.platform),
        isConnected: true,
      }),
      select: { grantedScopes: true, grantedScopesCapturedAt: true, id: true },
    });
    if (!credential)
      throw new NotFoundException({
        message: 'Connected account not found for this post.',
      });
    if (
      !timelineCapability(
        post.platform,
        credential.grantedScopesCapturedAt
          ? credential.grantedScopes
          : undefined,
      ).actions.includes(input.action)
    )
      throw new BadRequestException(
        'Reconnect this account with permission for this action.',
      );
    if (['reply', 'quote', 'comment'].includes(input.action) && !text)
      throw new BadRequestException('Enter the text to publish.');
    let receipt: Awaited<
      ReturnType<PrismaService['sourcePostNativeAction']['create']>
    >;
    try {
      receipt = await this.prisma.sourcePostNativeAction.create({
        data: {
          ...scope,
          ...(target.isComment ? { messageId: post.id } : { postId: post.id }),
          credentialId: input.credentialId,
          action: input.action,
          requestHash,
          idempotencyKey: input.idempotencyKey,
        },
      });
    } catch (error: unknown) {
      if (readRecord(error).code !== 'P2002') throw error;
      const existing = await this.prisma.sourcePostNativeAction.findFirst({
        where: scopedWhere(scope.organizationId, {
          brandId: scope.brandId,
          idempotencyKey: input.idempotencyKey,
        }),
      });
      if (!existing || existing.requestHash !== requestHash)
        throw new ConflictException(
          'This action key was already used for another request.',
        );
      return this.actionReceipt(existing);
    }
    try {
      const externalId = await this.provider.execute(
        scope,
        credential.id,
        post.platform,
        { action: input.action, text, externalId: post.externalId },
      );
      await this.prisma.sourcePostNativeAction.updateMany({
        where: scopedWhere(scope.organizationId, {
          brandId: scope.brandId,
          id: receipt.id,
        }),
        data: { status: SourcePostNativeActionStatus.COMPLETED, externalId },
      });
      return {
        id: receipt.id,
        status: SourcePostNativeActionStatus.COMPLETED,
        externalId,
      };
    } catch (error: unknown) {
      const failure = classifyTimelineError(error);
      const rejected = [
        'reconnect',
        'access_required',
        'rate_limited',
        'budget_blocked',
      ].includes(failure.status);
      const status = rejected
        ? SourcePostNativeActionStatus.FAILED
        : SourcePostNativeActionStatus.UNCERTAIN;
      const message = rejected
        ? failure.message
        : `${failure.message} Delivery could not be confirmed. Check the source before sending again.`;
      await this.prisma.sourcePostNativeAction.updateMany({
        where: scopedWhere(scope.organizationId, {
          brandId: scope.brandId,
          id: receipt.id,
        }),
        data: { status, message },
      });
      return {
        id: receipt.id,
        status,
        message,
      };
    }
  }
}
