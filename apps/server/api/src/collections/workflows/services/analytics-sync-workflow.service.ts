import { createHash } from 'node:crypto';
import {
  assertYoutubeAvailable,
  isYoutubeHiddenFrom,
  isYoutubePlatform,
  youtubeExclusionInput,
  youtubeExclusionKeySuffix,
} from '@api/action-origin/youtube-app-only.policy';
import type {
  SocialAnalyticsCollectionInput,
  TwitterAnalyticsCollectionInput,
  YouTubeAnalyticsCollectionInput,
} from '@api/analytics/analytics-collection-action.types';
import {
  ANALYTICS_ORGANIZATION_REFRESH_SOURCE,
  ANALYTICS_POST_REFRESH_SOURCE,
  analyticsRootActor,
  analyticsRootActorKey,
  denyAnalyticsCollectionActor,
  resolveAnalyticsCollectionAuthorization,
  resolveAnalyticsRootActor,
} from '@api/analytics/analytics-collection-actor';
import { AnalyticsProviderCollectionService } from '@api/analytics/services/analytics-provider-collection.service';
import { AnalyticsSocialCollectionService } from '@api/analytics/services/analytics-social-collection.service';
import { AnalyticsTwitterCollectionService } from '@api/analytics/services/analytics-twitter-collection.service';
import { AnalyticsYouTubeCollectionService } from '@api/analytics/services/analytics-youtube-collection.service';
import {
  CapturedReplyAnalyticsService,
  type CapturedReplyRecord,
} from '@api/analytics/services/captured-reply-analytics.service';
import { PostAnalyticsCollectionStateService } from '@api/analytics/services/post-analytics-collection-state.service';
import type { BrandAccessActor } from '@api/authorization/brand-access/brand-access.service';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { WorkflowInitiatingActor } from '@api/authorization/brand-access/workflow-actor.util';
import {
  type AnalyticsSyncCursor,
  type AnalyticsSyncItem,
  AnalyticsSyncService,
} from '@api/collections/content-performance/services/analytics-sync.service';
import { OutliersService } from '@api/collections/outliers/services/outliers.service';
import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import { extensionPublicationAnalyticsDiscoveryFilter } from '@api/collections/posts/services/post-publication-capture.filters';
import {
  extensionPublicationCaptureAnalyticsAvailability,
  isExtensionPublicationCapture,
} from '@api/collections/posts/services/post-publication-capture.util';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import {
  type SystemWorkflowGraphDefinition,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import {
  ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS,
  ANALYTICS_SYNC_ACTION_IDS,
  ANALYTICS_SYNC_WORKFLOW_TEMPLATES,
  type AnalyticsSyncWorkflowTemplate,
} from '@api/collections/workflows/templates/analytics-sync-workflows.template';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import type { WorkflowDefinitionInput } from '@api/collections/workflows/workflow-version-definition';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { createGenfeedActionNode } from '@genfeedai/actions';
import {
  CredentialPlatform,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { postExecutionStateReadFilter } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { AnalyticsPersistenceContext } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import type { ExecutionContext } from '@genfeedai/workflows/engine';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit } from '@nestjs/common';

type AnalyticsPost = PostEntity & {
  source?: string | null;
  brandId: string;
  credentialId?: string | null;
  externalId: string;
  organizationId: string;
  platform: CredentialPlatform;
};

type AnalyticsDiscovery = {
  attemptKey: string;
  posts: Array<{
    brandId: string;
    attemptKey: string;
    credentialId?: string;
    externalId: string;
    id: string;
    /** Stamped only from the validated hidden root; the child re-validates it from its own record. */
    initiatingActor?: WorkflowInitiatingActor;
    /** An Instagram thread child, or on X a captured reply: `id` is the comment. */
    isComment?: boolean;
    isVideo?: boolean;
    organizationId: string;
    platform: CredentialPlatform;
  }>;
  requested: number;
  skipped: number;
};

export type AnalyticsCollectionActionResult = {
  attempted: number;
  batches: number;
  outlierAccount: AnalyticsPersistenceContext;
};

type GenericAnalyticsWindow = {
  brandId?: string;
  isYoutubeExcluded?: boolean;
  organizationId: string;
  since?: string;
  /** Set on every page of a sync but the first. */
  after?: AnalyticsSyncCursor;
};

export type QueuedAnalyticsWorkflowResult = {
  jobId: string;
  workflowId: string;
};

/** All brands of this caller: a limited one must not join a wider run. */
function allBrandsKey(): string {
  const brandIds = getBrandLimit();
  return brandIds
    ? `some-${createHash('sha256')
        .update([...brandIds].sort().join())
        .digest('hex')
        .slice(0, 16)}`
    : 'all';
}

const DISCOVERY_LIMIT = 500;
const HOUR_MS = 60 * 60 * 1000;
const ANALYTICS_POST_REFRESH_PLATFORMS = [
  CredentialPlatform.FACEBOOK,
  CredentialPlatform.INSTAGRAM,
  CredentialPlatform.LINKEDIN,
  CredentialPlatform.MASTODON,
  CredentialPlatform.REDDIT,
  CredentialPlatform.PINTEREST,
  CredentialPlatform.THREADS,
  CredentialPlatform.TIKTOK,
  CredentialPlatform.TWITTER,
  CredentialPlatform.YOUTUBE,
] as const;

export function analyticsPostRefreshWorkflowId(
  platform: CredentialPlatform,
): string {
  return `analytics.post-refresh.${platform}`;
}

@Traced()
@Injectable()
export class AnalyticsSyncWorkflowService implements OnModuleInit {
  constructor(
    private readonly postsService: PostsService,
    private readonly collectionState: PostAnalyticsCollectionStateService,
    private readonly providerCollection: AnalyticsProviderCollectionService,
    private readonly socialCollection: AnalyticsSocialCollectionService,
    private readonly twitterCollection: AnalyticsTwitterCollectionService,
    private readonly youtubeCollection: AnalyticsYouTubeCollectionService,
    private readonly analyticsSync: AnalyticsSyncService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
    private readonly workflowRunner: SystemWorkflowRunnerService,
    private readonly outliers: OutliersService,
    private readonly prisma: PrismaService,
    private readonly brandAccess: BrandAccessService,
    private readonly capturedReplies: CapturedReplyAnalyticsService,
  ) {}

  onModuleInit(): void {
    this.workflowRunner.registerWorkflow(this.definition('analytics-sync'));
    this.workflowRunner.registerWorkflow(this.organizationRefreshDefinition());
    for (const platform of ANALYTICS_POST_REFRESH_PLATFORMS) {
      this.workflowRunner.registerWorkflow(
        this.postRefreshDefinition(platform),
      );
    }
  }

  async queueGenericSync(input: {
    brandId?: string;
    organizationId: string;
    since?: string;
    userId?: string;
  }): Promise<QueuedAnalyticsWorkflowResult> {
    const definition = this.definition('analytics-sync');
    const jobId = await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: {
          ...(input.brandId ? { brandId: input.brandId } : {}),
          ...(input.since ? { since: input.since } : {}),
          ...youtubeExclusionInput(),
        },
        organizationId: input.organizationId,
        source: 'analytics-api',
        userId: input.userId,
      },
      `analytics-sync-${input.organizationId}-${input.brandId ?? allBrandsKey()}-${input.since ? `since-${Date.parse(input.since)}-` : ''}${this.windowKey(5 * 60 * 1000)}${youtubeExclusionKeySuffix()}`,
      {
        attempts: 1,
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      },
    );
    return { jobId, workflowId: definition.canonicalId };
  }

  async queueOrganizationRefresh(input: {
    initiatingActor?: BrandAccessActor;
    organizationId: string;
    userId?: string;
  }): Promise<QueuedAnalyticsWorkflowResult> {
    const definition = this.organizationRefreshDefinition();
    const bound = this.boundRoot(input);
    const jobId = await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { ...bound.inputValues, ...youtubeExclusionInput() },
        organizationId: input.organizationId,
        source: ANALYTICS_ORGANIZATION_REFRESH_SOURCE,
        userId: bound.userId,
      },
      `analytics-refresh-${input.organizationId}-${this.windowKey(HOUR_MS)}${bound.jobSuffix}${youtubeExclusionKeySuffix()}`,
      {
        attempts: 1,
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      },
    );
    return { jobId, workflowId: definition.canonicalId };
  }

  async queuePostRefresh(input: {
    initiatingActor?: BrandAccessActor;
    organizationId: string;
    platform: CredentialPlatform;
    postId: string;
    userId?: string;
  }): Promise<QueuedAnalyticsWorkflowResult> {
    const canonicalId = analyticsPostRefreshWorkflowId(input.platform);
    const bound = this.boundRoot(input);
    const jobId = await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: canonicalId,
        canonicalId,
        inputValues: { ...bound.inputValues, postId: input.postId },
        organizationId: input.organizationId,
        postIds: [input.postId],
        source: ANALYTICS_POST_REFRESH_SOURCE,
        userId: bound.userId,
      },
      `analytics-post-refresh-${input.postId}-${this.windowKey(HOUR_MS)}${bound.jobSuffix}`,
      {
        attempts: 1,
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      },
    );
    return { jobId, workflowId: canonicalId };
  }

  /**
   * An actor-bound refresh persists the authenticated actor on its hidden root and runs as
   * that user; its job id carries the actor so it is never absorbed by an actor-less run.
   */
  private boundRoot(input: {
    initiatingActor?: BrandAccessActor;
    organizationId: string;
    userId?: string;
  }): {
    inputValues: Record<string, unknown>;
    jobSuffix: string;
    userId?: string;
  } {
    if (!input.initiatingActor)
      return { inputValues: {}, jobSuffix: '', userId: input.userId };
    const actor = analyticsRootActor(
      input.initiatingActor,
      input.organizationId,
    );
    if (input.userId !== undefined && input.userId !== actor.userId)
      return denyAnalyticsCollectionActor();
    return {
      inputValues: { initiatingActor: actor },
      jobSuffix: `-${analyticsRootActorKey(actor)}`,
      userId: actor.userId,
    };
  }

  findCapturedReply(
    scope: { brandId: string; organizationId: string },
    id: string,
  ): Promise<CapturedReplyRecord | null> {
    return this.capturedReplies.find(scope, id);
  }

  async discoverPosts(
    organizationId: string,
    input: Record<string, unknown>,
    context: ExecutionContext,
  ): Promise<AnalyticsDiscovery> {
    const initiatingActor = await resolveAnalyticsRootActor(
      { policy: this.brandAccess, prisma: this.prisma },
      context,
    );
    const attemptKey = `analytics:${organizationId}:${this.windowKey(HOUR_MS)}`;
    const isYoutubeExcluded = this.isYoutubeExcluded(input);
    const platforms = this.readPlatforms(input.platforms).filter(
      (platform) => !isYoutubeExcluded || !isYoutubePlatform(platform),
    );
    if (platforms.length === 0) {
      return { attemptKey, posts: [], requested: 0, skipped: 0 };
    }
    const analyticsEnabledOnly = input.analyticsEnabledOnly !== false;
    const postId = this.readOptionalString(input.postId);
    const where = scopedWhere(organizationId, {
      externalId: { not: null },
      replacedByMessageId: null,
      AND: [extensionPublicationAnalyticsDiscoveryFilter()],
      platform: platforms.length === 1 ? platforms[0] : { in: platforms },
      ...postExecutionStateReadFilter(TargetExecutionState.PUBLISHED),
      ...(analyticsEnabledOnly ? { isAnalyticsEnabled: { not: false } } : {}),
      ...(postId
        ? { id: postId }
        : { analyticsNextCollectAt: { lte: new Date() } }),
    });
    const result = await this.postsService.findAll(
      { orderBy: [{ analyticsNextCollectAt: 'asc' }, { id: 'asc' }], where },
      {
        customLabels,
        limit: DISCOVERY_LIMIT,
        page: 1,
        pagination: true,
      },
      false,
    );
    let skipped = 0;
    const posts = (result.docs as unknown as AnalyticsPost[]).flatMap(
      (post) => {
        if (
          isExtensionPublicationCapture(post) &&
          (post.isAnalyticsEnabled !== true ||
            extensionPublicationCaptureAnalyticsAvailability(post) !==
              'eligible')
        ) {
          skipped++;
          return [];
        }
        const id = this.readOptionalString(post.id);
        const brandId = this.readOptionalString(post.brandId);
        const externalId = this.readOptionalString(post.externalId);
        if (!id || !brandId || !externalId) {
          skipped++;
          return [];
        }
        const credentialId = this.readOptionalString(post.credentialId);
        return [
          {
            attemptKey,
            brandId,
            ...(credentialId ? { credentialId } : {}),
            externalId,
            id,
            ...(initiatingActor ? { initiatingActor } : {}),
            ...(post.platform === CredentialPlatform.FACEBOOK &&
            [
              PostCategory.VIDEO,
              PostCategory.REEL,
              PostCategory.STORY,
            ].includes(post.category)
              ? { isVideo: true }
              : {}),
            ...(post.platform === CredentialPlatform.INSTAGRAM && post.parentId
              ? { isComment: true }
              : {}),
            organizationId,
            platform: post.platform,
          },
        ];
      },
    );

    if (posts.length > 0) {
      await this.collectionState.markPending({
        attemptKey,
        requestedAt: new Date(),
        targets: posts.map(({ brandId, id, organizationId, platform }) => ({
          brandId,
          id,
          organizationId,
          platform,
        })),
      });
    }

    // One item asked for by its id is a post, else a captured reply.
    if (
      platforms.includes(CredentialPlatform.TWITTER) &&
      !(postId && posts.length > 0)
    ) {
      const replies = await this.capturedReplies.claimDue(
        organizationId,
        postId,
      );
      posts.push(
        ...replies.map((reply) => ({
          ...reply,
          attemptKey,
          ...(initiatingActor ? { initiatingActor } : {}),
          isComment: true,
          organizationId,
          platform: CredentialPlatform.TWITTER,
        })),
      );
    }

    return { attemptKey, posts, requested: posts.length, skipped };
  }

  /** Breakout capture runs only under an actor validated from the pinned hidden chain. */
  private authorizeCollection(context: ExecutionContext, item: unknown) {
    return resolveAnalyticsCollectionAuthorization(
      { policy: this.brandAccess, prisma: this.prisma },
      context,
      item,
    );
  }

  async collectFacebook(
    input: Record<string, unknown>,
    executionContext: ExecutionContext,
  ): Promise<AnalyticsCollectionActionResult> {
    const post = this.readAnalyticsItem(input.item);
    const authorization = await this.authorizeCollection(
      executionContext,
      input.item,
    );
    const { context } = await this.providerCollection.collectFacebook(
      this.socialJobData(post),
      authorization,
    );
    return this.completeCollection(context, input);
  }

  async collectSocial(
    input: Record<string, unknown>,
    executionContext: ExecutionContext,
  ): Promise<AnalyticsCollectionActionResult> {
    const post = this.readAnalyticsItem(input.item);
    const authorization = await this.authorizeCollection(
      executionContext,
      input.item,
    );
    const context = await this.socialCollection.collect(
      this.socialJobData(post),
      authorization,
    );
    return this.completeCollection(context, input);
  }

  async collectThreads(
    input: Record<string, unknown>,
    executionContext: ExecutionContext,
  ): Promise<AnalyticsCollectionActionResult> {
    const post = this.readAnalyticsItem(input.item);
    const authorization = await this.authorizeCollection(
      executionContext,
      input.item,
    );
    const { context } = await this.providerCollection.collectThreads(
      this.socialJobData(post),
      authorization,
    );
    return this.completeCollection(context, input);
  }

  async collectTwitter(
    input: Record<string, unknown>,
    executionContext: ExecutionContext,
  ): Promise<AnalyticsCollectionActionResult> {
    const post = this.readAnalyticsItem(input.item);
    if (!post.credentialId) {
      throw new Error(`Analytics post ${post.id} requires a credential`);
    }
    const data: TwitterAnalyticsCollectionInput = {
      attemptKey: post.attemptKey,
      credentialId: post.credentialId,
      posts: [this.collectionPost(post)],
    };
    const authorization = await this.authorizeCollection(
      executionContext,
      input.item,
    );
    const context = post.isComment
      ? await this.twitterCollection.collectReply(
          data,
          this.capturedReplies,
          authorization,
        )
      : await this.twitterCollection.collect(data, authorization);
    return this.completeCollection(context, input);
  }

  async collectYouTube(
    input: Record<string, unknown>,
    executionContext: ExecutionContext,
  ): Promise<AnalyticsCollectionActionResult> {
    assertYoutubeAvailable();
    const post = this.readAnalyticsItem(input.item);
    const data: YouTubeAnalyticsCollectionInput = {
      attemptKey: post.attemptKey,
      brandId: post.brandId,
      credentialId: post.credentialId,
      organizationId: post.organizationId,
      posts: [this.collectionPost(post)],
    };
    const authorization = await this.authorizeCollection(
      executionContext,
      input.item,
    );
    const context = await this.youtubeCollection.collect(data, authorization);
    return this.completeCollection(context, input);
  }

  private async completeCollection(
    context: AnalyticsPersistenceContext,
    input: Record<string, unknown>,
  ): Promise<AnalyticsCollectionActionResult> {
    if (input.deferOutlierRefresh !== true) await this.refreshAccount(context);
    return { attempted: 1, batches: 1, outlierAccount: context };
  }
  private refreshAccount(context: AnalyticsPersistenceContext) {
    return this.outliers.refresh({
      organizationId: context.organizationId,
      brandId: context.brandId,
      accountType: 'credential',
      accountId: context.credentialId,
    });
  }
  async finalizeCollection(
    organizationId: string,
    input: Record<string, unknown>,
  ) {
    const collection = this.readRecord(input.collection);
    const results = this.readArray(collection.results);
    const accounts = new Map<string, AnalyticsPersistenceContext>();
    let failed = 0;
    for (const raw of results) {
      const item = this.readRecord(raw);
      if (typeof item.jobId === 'string') continue;
      if (item.status === 'failed') {
        failed += 1;
        continue;
      }
      const result = this.readRecord(item.result);
      const account = this.readRecord(result.outlierAccount);
      if (
        account.organizationId !== organizationId ||
        !this.readOptionalString(account.brandId) ||
        !this.readOptionalString(account.credentialId)
      )
        throw new Error('Invalid analytics result account scope');
      const context = {
        organizationId,
        brandId: account.brandId as string,
        credentialId: account.credentialId as string,
      };
      accounts.set(
        JSON.stringify([context.brandId, context.credentialId]),
        context,
      );
    }
    for (const account of accounts.values()) await this.refreshAccount(account);
    return {
      attempted: results.length,
      batches: results.length,
      failed,
      status: failed
        ? ('completed_with_errors' as const)
        : ('completed' as const),
    };
  }

  async resolveGenericWindow(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<GenericAnalyticsWindow> {
    const request = input.continuation
      ? this.readRecord(input.continuation)
      : input;
    const brandId = this.readOptionalString(request.brandId);
    const since = this.readOptionalString(request.since);
    const after = this.readCursor(request.after);
    return {
      ...(after ? { after } : {}),
      ...(brandId ? { brandId } : {}),
      organizationId,
      ...(this.isYoutubeExcluded(request) ? { isYoutubeExcluded: true } : {}),
      ...(since ? { since: new Date(since).toISOString() } : {}),
    };
  }

  /**
   * One page of records, and the window of the page after it when there is one.
   * That page is a sync run of its own, queued once this one is.
   */
  async discoverGeneric(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<{
    continuations: GenericAnalyticsWindow[];
    items: AnalyticsSyncItem[];
  }> {
    const window = await this.resolveGenericWindow(
      organizationId,
      this.readRecord(input.window),
    );
    const { since, ...scope } = window;
    const { items, next } = await this.analyticsSync.discoverItems({
      ...scope,
      ...(since ? { since: new Date(since) } : {}),
    });
    return {
      continuations: next ? [{ ...window, after: next }] : [],
      items,
    };
  }

  persistGeneric(organizationId: string, input: Record<string, unknown>) {
    return this.analyticsSync.persistItem(organizationId, input.item);
  }

  syncGenericMemory(organizationId: string, input: Record<string, unknown>) {
    return this.analyticsSync.syncItemMemory(organizationId, input.persisted);
  }

  detectGenericAlerts(organizationId: string, input: Record<string, unknown>) {
    return this.analyticsSync.detectItemAlerts(organizationId, input.persisted);
  }

  // A system run carries the exclusion in its input. A run of a tenant's own
  // workflow carries the origin of whoever started it.
  private isYoutubeExcluded(input: Record<string, unknown>): boolean {
    return input.isYoutubeExcluded === true || isYoutubeHiddenFrom();
  }

  private definition(canonicalId: string): SystemWorkflowGraphDefinition {
    const template = ANALYTICS_SYNC_WORKFLOW_TEMPLATES.find(
      (candidate) => candidate.id === canonicalId,
    );
    if (!template?.nodes || template.nodes.length === 0) {
      throw new Error(`Unknown analytics workflow definition: ${canonicalId}`);
    }
    return this.templateDefinition(template, template.nodes.at(-1)?.id ?? '');
  }

  private organizationRefreshDefinition(): SystemWorkflowGraphDefinition {
    const branches = [
      {
        childWorkflowId: ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS.FACEBOOK,
        id: 'facebook',
        platforms: [CredentialPlatform.FACEBOOK],
      },
      {
        childWorkflowId: ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS.SOCIAL,
        id: 'social',
        platforms: [
          CredentialPlatform.INSTAGRAM,
          CredentialPlatform.LINKEDIN,
          CredentialPlatform.MASTODON,
          CredentialPlatform.REDDIT,
          CredentialPlatform.PINTEREST,
          CredentialPlatform.TIKTOK,
        ],
      },
      {
        childWorkflowId: ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS.THREADS,
        id: 'threads',
        platforms: [CredentialPlatform.THREADS],
      },
      {
        childWorkflowId: ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS.TWITTER,
        id: 'twitter',
        platforms: [CredentialPlatform.TWITTER],
      },
      {
        childWorkflowId: ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS.YOUTUBE,
        id: 'youtube',
        platforms: [CredentialPlatform.YOUTUBE],
      },
    ] as const;
    const nodes = branches.flatMap((branch, index) => [
      createGenfeedActionNode({
        actionId: ANALYTICS_SYNC_ACTION_IDS.DISCOVER_POSTS,
        id: `discover-${branch.id}`,
        inputVariableKeys: ['isYoutubeExcluded'],
        position: { x: index * 260, y: 0 },
        parameters: {
          analyticsEnabledOnly: !['twitter', 'youtube'].includes(branch.id),
          platforms: branch.platforms,
        },
      }),
      createGenfeedActionNode({
        actionId: 'workflow.for-each',
        id: `collect-each-${branch.id}`,
        parameters: {
          childWorkflowId: branch.childWorkflowId,
          itemInputKey: 'item',
          maxConcurrency: 5,
          mode: 'await',
          failureMode: 'collect',
          baseInput: { deferOutlierRefresh: true },
        },
        position: { x: index * 260, y: 220 },
      }),
      createGenfeedActionNode({
        actionId: ANALYTICS_SYNC_ACTION_IDS.FINALIZE_COLLECTION,
        id: `finalize-${branch.id}`,
        position: { x: index * 260, y: 440 },
      }),
    ]);
    const edges = branches.flatMap((branch) => [
      {
        id: `${branch.id}-discover-to-fanout`,
        source: `discover-${branch.id}`,
        sourceHandle: 'posts',
        target: `collect-each-${branch.id}`,
        targetHandle: 'items',
      },
      {
        id: `${branch.id}-fanout-to-finalize`,
        source: `collect-each-${branch.id}`,
        target: `finalize-${branch.id}`,
        targetHandle: 'collection',
      },
    ]);
    return {
      canonicalId: 'analytics.organization-refresh',
      changeSummary:
        'Leave YouTube out when the run was started outside the Genfeed app.',
      definition: {
        edges,
        inputVariables: [
          {
            key: 'isYoutubeExcluded',
            label: 'Leave YouTube out',
            required: false,
            type: 'boolean',
          },
        ],
        nodes,
      },
      description:
        'Collects due analytics through independent provider action branches.',
      label: 'Organization Analytics Refresh',
      resultNodeId: 'finalize-youtube',
      retention: SystemWorkflowRetention.BACKGROUND,
      version: 3,
    };
  }

  private postRefreshDefinition(
    platform: CredentialPlatform,
  ): SystemWorkflowGraphDefinition {
    const childWorkflowId = this.collectionWorkflowForPlatform(platform);
    return {
      canonicalId: analyticsPostRefreshWorkflowId(platform),
      changeSummary:
        'Await post collection before refreshing account baselines.',
      definition: {
        edges: [
          {
            id: 'discover-to-fanout',
            source: 'discover-post',
            sourceHandle: 'posts',
            target: 'collect-post',
            targetHandle: 'items',
          },
          {
            id: 'collect-to-finalize',
            source: 'collect-post',
            target: 'finalize-post',
            targetHandle: 'collection',
          },
        ],
        inputVariables: [
          {
            key: 'postId',
            label: 'Post ID',
            required: true,
            type: 'string',
          },
        ],
        nodes: [
          createGenfeedActionNode({
            actionId: ANALYTICS_SYNC_ACTION_IDS.DISCOVER_POSTS,
            id: 'discover-post',
            inputVariableKeys: ['postId'],
            parameters: {
              analyticsEnabledOnly: false,
              platforms: [platform],
            },
            position: { x: 0, y: 0 },
          }),
          createGenfeedActionNode({
            actionId: 'workflow.for-each',
            id: 'collect-post',
            parameters: {
              childWorkflowId,
              itemInputKey: 'item',
              maxConcurrency: 1,
              mode: 'await',
              failureMode: 'collect',
              baseInput: { deferOutlierRefresh: true },
            },
            position: { x: 0, y: 220 },
          }),
          createGenfeedActionNode({
            actionId: ANALYTICS_SYNC_ACTION_IDS.FINALIZE_COLLECTION,
            id: 'finalize-post',
            position: { x: 0, y: 440 },
          }),
        ],
      },
      description:
        'Collects fresh analytics for one authorized published post.',
      label: 'Post Analytics Refresh',
      resultNodeId: 'finalize-post',
      retention: SystemWorkflowRetention.BACKGROUND,
      version: 2,
    };
  }

  private collectionWorkflowForPlatform(
    platform: CredentialPlatform,
  ): (typeof ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS)[keyof typeof ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS] {
    switch (platform) {
      case CredentialPlatform.FACEBOOK:
        return ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS.FACEBOOK;
      case CredentialPlatform.THREADS:
        return ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS.THREADS;
      case CredentialPlatform.TWITTER:
        return ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS.TWITTER;
      case CredentialPlatform.YOUTUBE:
        return ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS.YOUTUBE;
      case CredentialPlatform.INSTAGRAM:
      case CredentialPlatform.LINKEDIN:
      case CredentialPlatform.MASTODON:
      case CredentialPlatform.REDDIT:
      case CredentialPlatform.PINTEREST:
      case CredentialPlatform.TIKTOK:
        return ANALYTICS_COLLECTION_CHILD_WORKFLOW_IDS.SOCIAL;
      default:
        throw new Error(
          `Analytics refresh does not support platform ${platform}`,
        );
    }
  }

  private templateDefinition(
    template: AnalyticsSyncWorkflowTemplate,
    resultNodeId: string,
  ): SystemWorkflowGraphDefinition {
    return {
      canonicalId: template.id,
      changeSummary: template.changeSummary,
      retention: SystemWorkflowRetention.BACKGROUND,
      definition: {
        edges: template.edges ?? [],
        inputVariables:
          (template.inputVariables as WorkflowDefinitionInput['inputVariables']) ??
          [],
        nodes: template.nodes ?? [],
      },
      description: template.description,
      label: template.name,
      resultNodeId,
      version: template.version,
    };
  }

  private readPlatforms(value: unknown): CredentialPlatform[] {
    if (!Array.isArray(value)) {
      throw new Error('Analytics discovery requires platforms');
    }
    const allowed = new Set(Object.values(CredentialPlatform));
    const platforms = value.filter(
      (item): item is CredentialPlatform =>
        typeof item === 'string' && allowed.has(item as CredentialPlatform),
    );
    if (platforms.length === 0) {
      throw new Error('Analytics discovery received no supported platforms');
    }
    return platforms;
  }

  private readAnalyticsItem(
    value: unknown,
  ): AnalyticsDiscovery['posts'][number] {
    const item = this.readRecord(value);
    const platform = this.readPlatforms([item.platform])[0];
    if (!platform) {
      throw new Error('Analytics collection item requires platform');
    }
    return {
      attemptKey: this.requiredString(item.attemptKey, 'attemptKey'),
      brandId: this.requiredString(item.brandId, 'brandId'),
      ...(this.readOptionalString(item.credentialId)
        ? { credentialId: this.readOptionalString(item.credentialId) }
        : {}),
      externalId: this.requiredString(item.externalId, 'externalId'),
      id: this.requiredString(item.id, 'id'),
      ...(item.isComment === true ? { isComment: true } : {}),
      ...(item.isVideo === true ? { isVideo: true } : {}),
      organizationId: this.requiredString(
        item.organizationId,
        'organizationId',
      ),
      platform,
    };
  }

  private socialJobData(
    post: AnalyticsDiscovery['posts'][number],
  ): SocialAnalyticsCollectionInput {
    return {
      attemptKey: post.attemptKey,
      posts: [
        {
          brandId: post.brandId,
          ...(post.credentialId ? { credentialId: post.credentialId } : {}),
          externalId: post.externalId,
          id: post.id,
          ...(post.isComment ? { isComment: true } : {}),
          ...(post.isVideo ? { isVideo: true } : {}),
          organizationId: post.organizationId,
          platform: post.platform,
        },
      ],
    };
  }

  private collectionPost(post: AnalyticsDiscovery['posts'][number]) {
    return {
      brandId: post.brandId,
      externalId: post.externalId,
      id: post.id,
      organizationId: post.organizationId,
    };
  }

  private readArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
  }

  private requiredString(value: unknown, field: string): string {
    const resolved = this.readOptionalString(value);
    if (!resolved) {
      throw new Error(`Analytics workflow requires ${field}`);
    }
    return resolved;
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private readCursor(value: unknown): AnalyticsSyncCursor | undefined {
    const { date, id } = this.readRecord(value);
    return typeof date === 'string' && typeof id === 'string'
      ? { date, id }
      : undefined;
  }

  private readOptionalString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
      ? value
      : undefined;
  }

  private windowKey(windowMs: number): number {
    return Math.floor(Date.now() / windowMs);
  }
}
