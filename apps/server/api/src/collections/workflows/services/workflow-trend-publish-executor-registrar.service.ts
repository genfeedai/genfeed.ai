import { randomUUID } from 'node:crypto';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  filterTargetsByMediaCapability,
  toValidationMediaFromIngredientIds,
} from '@api/collections/posts/services/channel-target-schedule-validation.util';
import {
  PostAccountFanoutService,
  type PostAccountTarget,
} from '@api/collections/posts/services/post-account-fanout.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import { SocialAdapterFactory } from '@api/collections/workflows/services/adapters/social-adapter.factory';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.types';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import {
  BrandPublishPolicyService,
  resolveBrandPolicyDraftFormat,
} from '@api/services/brand-publish-policy/brand-publish-policy.service';
import {
  type BrandedPublishHold,
  BrandedPublishHoldService,
} from '@api/services/branded-text-generation/branded-publish-hold.service';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ActivitySource,
  Platform,
  PostCategory,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { TREND_DIGEST_CREDIT_COST } from '@genfeedai/contracts/constants';
import {
  assembleTrendDigest,
  buildTrendDigestHtml,
  buildTrendDigestSubject,
  type RawTrendTopic,
  type RawTrendVideo,
  type TrendDigestItem,
  trendDigestItemKey,
} from '@genfeedai/helpers';
import type {
  DigestTrendsLookup,
  KeywordTriggerPlatform,
  SocialPlatform,
  TrendDigestEntry,
  TrendPlatform,
  TrendTriggerOutput,
} from '@genfeedai/workflows/engine';
import {
  createPublishExecutor,
  createSendEmailExecutor,
  createTrendHashtagInspirationExecutor,
  createTrendSoundInspirationExecutor,
  createTrendTriggerExecutor,
  createTrendVideoInspirationExecutor,
  TrendDigestExecutor,
  type WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

const NON_ALPHANUMERIC_RUNS_PATTERN = /[^a-z0-9]+/g;
const EDGE_HYPHEN_PATTERN = /^-|-$/g;
const LEADING_HASH_PATTERN = /^#/;
const TREND_DIGEST_WORKLOAD_TYPE = 'workflow-trend-digest';
const DIGEST_CHARGE_DESCRIPTION = 'Daily trends digest';
/** Long enough to settle right after delivery, short enough to free a stranded hold. */
const DIGEST_HOLD_TTL_MS = 60 * 60 * 1000;
const DIGEST_SENT_CACHE_PREFIX = 'trends:digest-sent';
/** A clip stays out of the digest for two weeks after it was shown. */
const DIGEST_SENT_TTL_SECONDS = 14 * 24 * 60 * 60;
/** Bounds the remembered list; the digest shows at most a few rows a day. */
const DIGEST_SENT_KEY_LIMIT = 200;

@Traced()
@Injectable()
export class WorkflowTrendPublishExecutorRegistrarService {
  private readonly logContext = 'WorkflowEngineAdapterService';

  constructor(
    private readonly helper: WorkflowEngineExecutorHelperService,
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    @Optional() private readonly socialAdapterFactory?: SocialAdapterFactory,
    @Optional() private readonly trendsService?: TrendsService,
    @Optional() private readonly activityRecorder?: ActivityRecorderService,
    @Optional() private readonly cacheService?: CacheService,
    @Optional() private readonly prismaService?: PrismaService,
    @Optional() private readonly creditsUtilsService?: CreditsUtilsService,
    @Optional() private readonly postsService?: PostsService,
    @Optional()
    private readonly postAccountFanoutService?: PostAccountFanoutService,
    @Optional()
    private readonly workflowExecutionQueueService?: WorkflowExecutionQueueService,
    @Optional()
    private readonly brandPublishPolicy?: BrandPublishPolicyService,
  ) {}

  register(engine: WorkflowEngine): void {
    this.registerTrendTriggerExecutor(engine);
    this.registerTrendInspirationExecutors(engine);
    this.registerSendEmailExecutor(engine);
    this.registerTrendDigestExecutor(engine);
    this.registerPublishExecutor(engine);
  }

  async applyScheduledDigestCharge(
    workflowId: string,
    summaries: Array<{ nodeType: string; output?: Record<string, unknown> }>,
  ): Promise<void> {
    if (!this.creditsUtilsService) {
      return;
    }

    const digest = summaries.find(
      (summary) => summary.nodeType === 'trendDigest',
    )?.output;
    const email = summaries.find(
      (summary) => summary.nodeType === 'sendEmail',
    )?.output;

    if (digest?.skipped !== false) {
      return;
    }
    if (email?.sent !== true) {
      return;
    }

    const orgId = typeof digest.orgId === 'string' ? digest.orgId : null;
    const ownerUserId =
      typeof digest.ownerUserId === 'string' ? digest.ownerUserId : null;
    const creditCost =
      typeof digest.creditCost === 'number'
        ? digest.creditCost
        : TREND_DIGEST_CREDIT_COST;

    if (!orgId || !ownerUserId) {
      this.loggerService.warn(
        `${this.logContext} trend digest charge skipped — missing orgId or ownerUserId after delivery`,
        { orgId, ownerUserId, workflowId },
      );
      return;
    }

    // One hold per workflow and UTC day, kept in the credit ledger and not in
    // Redis. Reserve and settle are both keyed, so running this twice charges
    // once and a second run settles a hold the first left behind; a Redis
    // outage cannot skip the charge. A hold nothing settles expires and frees
    // the credits.
    const day = this.digestUtcDateKey();
    const idempotencyKey = `${TREND_DIGEST_WORKLOAD_TYPE}:${workflowId}:${day}`;
    try {
      const reservation = await this.creditsUtilsService.reserveCredits({
        actorUserId: ownerUserId,
        amount: creditCost,
        description: DIGEST_CHARGE_DESCRIPTION,
        expiresAt: new Date(Date.now() + DIGEST_HOLD_TTL_MS),
        idempotencyKey,
        organizationId: orgId,
        source: ActivitySource.TREND_SCAN,
        workloadId: `${workflowId}:${day}`,
        workloadType: TREND_DIGEST_WORKLOAD_TYPE,
      });
      await this.creditsUtilsService.settleReservation({
        actorUserId: ownerUserId,
        actualAmount: creditCost,
        description: DIGEST_CHARGE_DESCRIPTION,
        organizationId: orgId,
        reservationId: reservation.id,
        settlementIdempotencyKey: idempotencyKey,
        source: ActivitySource.TREND_SCAN,
      });
    } catch (error) {
      this.loggerService.error(
        `${this.logContext} trend digest charge failed`,
        { error, organizationId: orgId, workflowId },
      );
    }
  }

  private registerTrendTriggerExecutor(engine: WorkflowEngine): void {
    const executor = createTrendTriggerExecutor(async (params) => {
      const keywordMatch = await this.findTrendFromSocialKeywordMatch(params);
      if (keywordMatch) {
        return keywordMatch;
      }

      const topic = params.keywords.find(
        (keyword) => keyword.trim().length > 0,
      );
      if (!topic) {
        return null;
      }

      return {
        hashtags: [this.helper.buildHashtag(topic)],
        platform: params.platform,
        soundId: null,
        topic,
        trendId: `analytics-${params.platform}-${topic
          .toLowerCase()
          .replace(NON_ALPHANUMERIC_RUNS_PATTERN, '-')
          .replace(EDGE_HYPHEN_PATTERN, '')}`,
        videoUrl: null,
        viralScore: params.minViralScore,
      };
    });
    engine.registerExecutor(
      executor.nodeType,
      this.helper.wrapEngineExecutor(executor),
    );
  }

  private registerTrendInspirationExecutors(engine: WorkflowEngine): void {
    const trendsService = this.trendsService;

    const hashtagExecutor = createTrendHashtagInspirationExecutor(
      trendsService
        ? async ({ platform, hashtag }) => {
            const hashtags = await trendsService.getTrendingHashtags({
              limit: 25,
              platform,
            });
            const selected =
              (hashtag
                ? hashtags.find(
                    (item) =>
                      item.hashtag
                        .replace(LEADING_HASH_PATTERN, '')
                        .toLowerCase() === hashtag.toLowerCase(),
                  )
                : undefined) ?? hashtags[0];
            if (!selected) {
              return null;
            }

            return {
              hashtag: selected.hashtag,
              platform:
                typeof selected.platform === 'string'
                  ? this.normalizeTrendPlatform(selected.platform)
                  : platform,
              postCount:
                typeof selected.postCount === 'number'
                  ? selected.postCount
                  : null,
              relatedHashtags: selected.relatedHashtags ?? [],
            };
          }
        : undefined,
    );
    const soundExecutor = createTrendSoundInspirationExecutor(
      trendsService
        ? async ({ minUsageCount, maxDuration }) => {
            const sounds = await trendsService.getTrendingSounds({ limit: 50 });
            const selected = sounds.find((sound) => {
              const usageCount =
                typeof sound.usageCount === 'number' ? sound.usageCount : 0;
              const duration =
                typeof sound.duration === 'number' ? sound.duration : null;
              return (
                usageCount >= minUsageCount &&
                (maxDuration === null ||
                  duration === null ||
                  duration <= maxDuration)
              );
            });
            if (!selected) {
              return null;
            }

            const soundId =
              selected.soundId ?? selected.externalId ?? selected.id;
            if (!soundId) {
              return null;
            }

            return {
              authorName: selected.authorName ?? null,
              coverUrl: selected.coverUrl ?? null,
              duration:
                typeof selected.duration === 'number'
                  ? selected.duration
                  : null,
              growthRate:
                typeof selected.growthRate === 'number'
                  ? selected.growthRate
                  : null,
              soundId,
              soundName: selected.soundName ?? soundId,
              soundUrl: selected.playUrl ?? null,
              usageCount:
                typeof selected.usageCount === 'number'
                  ? selected.usageCount
                  : null,
            };
          }
        : undefined,
    );
    const videoExecutor = createTrendVideoInspirationExecutor(
      trendsService
        ? async ({ platform, trendId, minViralScore }) => {
            const videos = await trendsService.getViralVideos({
              limit: 25,
              minViralScore,
              platform,
            });
            const selected =
              (trendId
                ? videos.find(
                    (item) =>
                      item.id === trendId || item.externalId === trendId,
                  )
                : undefined) ?? videos[0];
            if (!selected) {
              return null;
            }

            const selectedTrendId = selected.id ?? selected.externalId;
            if (!selectedTrendId) {
              return null;
            }

            return {
              description: selected.description ?? null,
              duration:
                typeof selected.duration === 'number'
                  ? selected.duration
                  : null,
              hashtags: selected.hashtags ?? [],
              hook: selected.hook ?? null,
              platform:
                typeof selected.platform === 'string'
                  ? this.normalizeTrendPlatform(selected.platform)
                  : platform,
              soundId: selected.soundId ?? null,
              title: selected.title ?? null,
              trendId: selectedTrendId,
              videoUrl: selected.videoUrl ?? selected.playUrl ?? null,
            };
          }
        : undefined,
    );

    for (const executor of [hashtagExecutor, soundExecutor, videoExecutor]) {
      engine.registerExecutor(
        executor.nodeType,
        this.helper.wrapEngineExecutor(executor),
      );
    }
  }

  private normalizeTrendPlatform(
    platform: string,
  ): 'tiktok' | 'instagram' | 'twitter' | 'youtube' | 'reddit' {
    switch (platform.toLowerCase()) {
      case 'instagram':
      case 'twitter':
      case 'youtube':
      case 'reddit':
        return platform.toLowerCase() as
          | 'instagram'
          | 'twitter'
          | 'youtube'
          | 'reddit';
      default:
        return 'tiktok';
    }
  }

  private registerSendEmailExecutor(engine: WorkflowEngine): void {
    if (!this.activityRecorder) {
      this.loggerService.warn(
        `${this.logContext} ActivityRecorderService unavailable — sendEmail node disabled`,
      );
      return;
    }

    const recorder = this.activityRecorder;
    const executor = createSendEmailExecutor(
      async ({ html, idempotencyKey, organizationId, subject, to }) => {
        // The node's execution-scoped key makes a retried step send once.
        const key = idempotencyKey ?? `${organizationId}/${to}/${Date.now()}`;
        await recorder.dispatch({
          deduplicationKey: `message.workflow-email/${key}`,
          messages: [
            {
              destination: to,
              message: {
                action: 'send_email',
                payload: { html, subject, to },
                type: 'email',
              },
            },
          ],
          organizationId,
          source: { id: key, type: 'workflow_node' },
          topic: 'workflow.status',
        });
      },
    );

    engine.registerExecutor(
      executor.nodeType,
      this.helper.wrapEngineExecutor(executor),
    );
  }

  private registerTrendDigestExecutor(engine: WorkflowEngine): void {
    if (
      !this.trendsService ||
      !this.prismaService ||
      !this.cacheService ||
      !this.creditsUtilsService
    ) {
      this.loggerService.warn(
        `${this.logContext} dependencies unavailable — trendDigest node disabled`,
      );
      return;
    }

    const trends = this.trendsService;
    const prisma = this.prismaService;
    const cache = this.cacheService;
    const credits = this.creditsUtilsService;
    const appUrl = String(this.configService.get('GENFEEDAI_APP_URL') ?? '');
    const executor = new TrendDigestExecutor();

    executor.setOwnerResolver(async (organizationId) => {
      const organization = await prisma.organization.findFirst({
        select: { user: { select: { email: true } }, userId: true },
        where: { id: organizationId, isDeleted: false },
      });
      if (!organization) {
        return null;
      }
      return {
        email: organization.user?.email ?? null,
        userId: organization.userId ?? null,
      };
    });
    executor.setTrendsProvider(
      async ({ organizationId, topN, minViralScore, platforms }) => {
        const sentKeys = await this.readSentDigestKeys(cache, organizationId);
        const lookup = await this.collectDigestTrends(
          trends,
          topN,
          minViralScore,
          platforms,
          organizationId,
          sentKeys,
        );
        await this.rememberSentDigestKeys(
          cache,
          organizationId,
          sentKeys,
          lookup.trends,
        );
        return lookup;
      },
    );
    executor.setIdempotencyGuard((key, ttlSeconds) =>
      cache.acquireLock(key, ttlSeconds),
    );
    executor.setCreditsChecker((organizationId, cost) =>
      credits.checkOrganizationCreditsAvailable(organizationId, cost),
    );
    executor.setRenderer((items, options) => ({
      html: buildTrendDigestHtml(items, {
        appUrl,
        brandLabel: options.brandLabel,
        headerTitle: options.headerTitle,
        minViralScore: options.minViralScore,
      }),
      subject: buildTrendDigestSubject(items),
    }));

    engine.registerExecutor(
      executor.nodeType,
      this.helper.wrapEngineExecutor(executor),
    );
  }

  /**
   * Text a branded receipt did not clear (#5786), or that breaks the brand
   * Policy on any destination (#7339), is saved as a draft, never scheduled
   * unattended: a member approves it in the app first.
   */
  private async findTextPublishHold(
    publishHold: BrandedPublishHoldService | undefined,
    input: {
      brandId: string;
      caption: string;
      ingredients: string[];
      organizationId: string;
      platforms: readonly string[];
      scheduledFor: Date;
    },
  ) {
    const receiptHold = await publishHold?.findHoldForText(
      input.organizationId,
      input.brandId,
      input.caption,
    );
    if (receiptHold || !this.brandPublishPolicy) return receiptHold ?? null;
    const categories = await this.brandPublishPolicy.readIngredientCategories(
      input.organizationId,
      input.ingredients,
    );
    return (
      (await publishHold?.findPolicyHoldForText(
        {
          brandId: input.brandId,
          format: resolveBrandPolicyDraftFormat(null, categories),
          organizationId: input.organizationId,
          publishAt: input.scheduledFor,
          text: input.caption,
        },
        input.platforms,
      )) ?? null
    );
  }

  /**
   * The accounts a publish node posts to. A brand may hold several accounts on
   * one platform, so a publish node expands into one post per connected
   * account. They share a groupId so downstream review and notifications still
   * see a single batch.
   */
  private filterPublishTargets(
    resolvedTargets: PostAccountTarget[],
    input: {
      category: PostCategory;
      ingredients: string[];
      isScheduling: boolean;
      workflowId: string;
    },
  ): PostAccountTarget[] {
    // Only filter when this run actually schedules the fan-out — a
    // caption-only draft is fine to create on every platform, it's
    // SCHEDULED that the channel contract rejects (#5193). Filtering
    // before `create()` means a video-only platform in the fan-out is
    // skipped instead of creating a post the choke point then rejects.
    if (!input.isScheduling) return resolvedTargets;
    const { eligible, skipped } = filterTargetsByMediaCapability(
      resolvedTargets,
      toValidationMediaFromIngredientIds(input.ingredients, input.category),
    );
    if (skipped.length > 0) {
      this.loggerService.warn('Skipped publish node targets requiring media', {
        logContext: this.logContext,
        platforms: skipped.map((target) => target.platform),
        workflowId: input.workflowId,
      });
    }
    return eligible;
  }

  private registerPublishExecutor(engine: WorkflowEngine): void {
    const postsService = this.postsService;
    const fanoutService = this.postAccountFanoutService;
    const brandPublishPolicy = this.brandPublishPolicy;
    const publishHold =
      this.prismaService && brandPublishPolicy
        ? new BrandedPublishHoldService(this.prismaService, brandPublishPolicy)
        : undefined;
    const executor = createPublishExecutor(
      async ({
        brandId,
        caption,
        media,
        organizationId,
        platforms,
        scheduledFor,
        targetKeyword,
        triggerSeoOptimization,
        userId,
        workflowId,
      }) => {
        if (!postsService || !fanoutService) {
          return {
            platforms,
            postIds: [],
            scheduledFor,
            status: scheduledFor ? 'scheduled' : 'queued',
          };
        }

        const ingredients = this.helper.extractPublishIngredientIds(media);
        const holdInput = scheduledFor
          ? {
              brandId,
              caption,
              ingredients,
              organizationId,
              platforms,
              scheduledFor,
            }
          : null;
        // The hold is judged before any lock, so the Policy judge's model call
        // never runs under it.
        const previewHold = holdInput
          ? await this.findTextPublishHold(publishHold, holdInput)
          : null;
        const category =
          ingredients.length > 0 ? PostCategory.IMAGE : PostCategory.TEXT;
        // Resolved before any lock: caption variations may need a model call.
        const resolvedTargets = await fanoutService.resolveTargets({
          brandId,
          caption,
          organizationId,
          platforms,
        });
        const publish = async (hold: BrandedPublishHold | null) => {
          const scheduledSlot = hold ? null : scheduledFor;
          const postIds: string[] = [];
          const publishedPlatforms: SocialPlatform[] = [];

          const targets = this.filterPublishTargets(resolvedTargets, {
            category,
            ingredients,
            isScheduling: Boolean(scheduledSlot),
            workflowId,
          });
          const groupId = randomUUID();

          for (const target of targets) {
            const post = await postsService.create({
              brandId: brandId,
              category,
              credentialId: target.credentialId,
              description: target.caption,
              groupId,
              ingredients,
              label: this.helper.buildPostLabel(target.caption),
              organizationId: organizationId,
              platform: target.platform,
              scheduledDate: scheduledSlot ?? undefined,
              targetExecutionState: scheduledSlot
                ? TargetExecutionState.SCHEDULED
                : TargetExecutionState.DRAFT,
              userId: userId,
              visibility: PostVisibility.PUBLIC,
            });

            postIds.push(post.id.toString());
            if (hold?.reason === 'policy_violation')
              await brandPublishPolicy?.recordViolations(
                organizationId,
                post.id.toString(),
                hold.violations,
              );

            const publishedPlatform = target.platform as SocialPlatform;
            if (!publishedPlatforms.includes(publishedPlatform)) {
              publishedPlatforms.push(publishedPlatform);
            }
          }

          if (triggerSeoOptimization && !scheduledFor && postIds.length > 0) {
            await this.emitPostPublishedIfSafe({
              brandId,
              caption,
              organizationId,
              platforms: publishedPlatforms,
              postIds,
              targetKeyword: targetKeyword ?? null,
              userId,
              workflowId,
            });
          }

          const status: 'held' | 'queued' | 'scheduled' = hold
            ? 'held'
            : scheduledFor
              ? 'scheduled'
              : 'queued';
          return {
            ...(hold ? { holdReason: hold.reason } : {}),
            platforms: publishedPlatforms,
            postIds,
            scheduledFor: scheduledSlot,
            status,
          };
        };
        if (!holdInput || previewHold || !brandPublishPolicy)
          return publish(previewHold);
        // The Policy's post caps are counted and the posts scheduled under one
        // lock, so concurrent publishes cannot both take the last slot.
        return brandPublishPolicy.withPostCapLock(
          { brandId, organizationId },
          async (isLocked) =>
            publish(
              isLocked
                ? await this.findTextPublishHold(publishHold, holdInput)
                : previewHold,
            ),
        );
      },
    );
    engine.registerExecutor(
      executor.nodeType,
      this.helper.wrapEngineExecutor(executor),
    );
  }

  private async emitPostPublishedIfSafe(params: {
    organizationId: string;
    userId: string;
    brandId: string;
    postIds: string[];
    platforms: SocialPlatform[];
    caption: string;
    targetKeyword: string | null;
    workflowId?: string;
  }): Promise<void> {
    let isPostPublishWorkflow = false;
    if (this.prismaService && params.workflowId) {
      try {
        const workflowDoc = await this.prismaService.workflow.findFirst({
          select: {
            currentVersion: { select: { graph: true } },
          },
          where: scopedWhere(params.organizationId, {
            id: params.workflowId,
          }),
        });
        const graph = workflowDoc?.currentVersion?.graph;
        const graphNodes =
          graph !== null && typeof graph === 'object' && !Array.isArray(graph)
            ? (graph as { nodes?: unknown }).nodes
            : undefined;
        const nodes = Array.isArray(graphNodes)
          ? (graphNodes as Array<{ type?: string }>)
          : [];
        isPostPublishWorkflow = nodes.some(
          (node) => node.type === 'postPublishTrigger',
        );
      } catch {
        isPostPublishWorkflow = true;
      }
    }

    if (isPostPublishWorkflow) {
      this.loggerService.debug(
        `${this.logContext} skipping post-published re-emit — workflow ${params.workflowId} is itself a postPublishTrigger workflow`,
        {
          organizationId: params.organizationId,
          workflowId: params.workflowId,
        },
      );
      return;
    }

    await this.emitPostPublishedEvent({
      brandId: params.brandId,
      caption: params.caption,
      organizationId: params.organizationId,
      platforms: params.platforms,
      postIds: params.postIds,
      status: 'queued',
      targetKeyword: params.targetKeyword,
      userId: params.userId,
    });
  }

  private async emitPostPublishedEvent(params: {
    organizationId: string;
    userId: string;
    brandId: string;
    postIds: string[];
    platforms: SocialPlatform[];
    caption: string;
    targetKeyword: string | null;
    status?: string;
  }): Promise<void> {
    if (!this.workflowExecutionQueueService) {
      return;
    }

    const event: TriggerEvent = {
      data: {
        brandId: params.brandId,
        caption: params.caption,
        content: params.caption,
        platforms: params.platforms,
        postIds: params.postIds,
        status: params.status ?? 'queued',
        targetKeyword: params.targetKeyword,
        title: null,
      },
      organizationId: params.organizationId,
      platform: params.platforms[0] ?? 'multi',
      type: 'post-published',
      userId: params.userId,
    };

    try {
      await this.workflowExecutionQueueService.queueTriggerEvent(event);
    } catch (error) {
      this.loggerService.error(
        `${this.logContext} failed to emit post-published event`,
        {
          error: error instanceof Error ? error.message : String(error),
          organizationId: params.organizationId,
        },
      );
    }
  }

  async buildDigestTrends(
    trends: TrendsService,
    topN: number,
    minViralScore: number,
    platforms: string[],
    organizationId?: string,
  ): Promise<TrendDigestEntry[]> {
    const lookup = await this.collectDigestTrends(
      trends,
      topN,
      minViralScore,
      platforms,
      organizationId,
    );
    return lookup.trends;
  }

  /**
   * The digest is written for one brand: only videos and topics that match the
   * brand's niche reach it, and each gets an angle and a post idea. Hashtags
   * and sounds are left out because neither is something to post about. An org
   * with no brand or no niche gets no digest, never the global chart.
   */
  async collectDigestTrends(
    trends: TrendsService,
    topN: number,
    minViralScore: number,
    platforms: string[],
    organizationId?: string,
    excludeKeys?: ReadonlySet<string>,
  ): Promise<DigestTrendsLookup> {
    const empty: DigestTrendsLookup = { sourceTopicCount: 0, trends: [] };
    if (!organizationId) {
      return empty;
    }

    let sources: Awaited<ReturnType<TrendsService['getBrandDigestSources']>>;
    try {
      sources = await trends.getBrandDigestSources(organizationId, {
        minViralScore,
      });
    } catch (error) {
      this.loggerService.error(`${this.logContext} trend digest fetch failed`, {
        error,
      });
      return empty;
    }
    if (!sources) {
      return empty;
    }

    const assembly = assembleTrendDigest(
      {
        hashtags: [],
        sounds: [],
        topics: sources.topics satisfies RawTrendTopic[],
        videos: sources.videos satisfies RawTrendVideo[],
      },
      { excludeKeys, limit: topN, minViralScore, platforms },
    );

    return {
      alreadySentCount: assembly.alreadySentCount,
      brandLabel: sources.brand.label,
      sourceTopicCount: assembly.sourceTopicCount,
      trends: await this.addAngles(trends, assembly.items, sources.brand),
    };
  }

  /** Keys of the videos and topics this org's earlier digests already showed. */
  private async readSentDigestKeys(
    cache: CacheService,
    organizationId: string,
  ): Promise<ReadonlySet<string>> {
    const stored = await cache.get<string[]>(
      cache.generateKey(DIGEST_SENT_CACHE_PREFIX, organizationId),
    );
    return new Set(Array.isArray(stored) ? stored : []);
  }

  /**
   * Remembers what this digest shows so tomorrow's lead story is a different
   * clip. Recorded when the digest is built, like the once-a-day marker, so a
   * send that fails is not retried with the same lead.
   */
  private async rememberSentDigestKeys(
    cache: CacheService,
    organizationId: string,
    previous: ReadonlySet<string>,
    shown: TrendDigestItem[],
  ): Promise<void> {
    if (shown.length === 0) {
      return;
    }
    const keys = [
      ...previous,
      ...shown.map((item) => trendDigestItemKey(item)),
    ].slice(-DIGEST_SENT_KEY_LIMIT);
    await cache.set(
      cache.generateKey(DIGEST_SENT_CACHE_PREFIX, organizationId),
      keys,
      { ttl: DIGEST_SENT_TTL_SECONDS },
    );
  }

  /** A failed or partial answer leaves those rows without an idea; it never drops them. */
  private async addAngles(
    trends: TrendsService,
    items: TrendDigestItem[],
    brand: { description?: string; label: string },
  ): Promise<TrendDigestItem[]> {
    if (
      items.length === 0 ||
      typeof trends.generateDigestAngles !== 'function'
    ) {
      return items;
    }
    const angles = await trends.generateDigestAngles(items, {
      description: brand.description,
      label: brand.label,
    });
    return items.map((item, index) => {
      const angle = angles.get(index);
      return angle
        ? {
            ...item,
            angle: angle.angle,
            postIdea: {
              caption: angle.caption,
              format: angle.format,
              hook: angle.hook,
            },
          }
        : item;
    });
  }

  private async findTrendFromSocialKeywordMatch(params: {
    organizationId: string;
    platform: TrendPlatform;
    minViralScore: number;
    keywords: string[];
    excludeKeywords: string[];
    lastTrendId: string | null;
  }): Promise<TrendTriggerOutput | null> {
    const keywordPlatform = this.toKeywordTriggerPlatform(params.platform);
    if (
      !keywordPlatform ||
      !this.socialAdapterFactory?.isSupported(params.platform)
    ) {
      return null;
    }

    const checker = this.socialAdapterFactory
      .getAdapter(params.platform)
      .createKeywordChecker?.();

    if (!checker) {
      return null;
    }

    const match = await checker({
      caseSensitive: false,
      excludeKeywords: params.excludeKeywords,
      keywords: params.keywords,
      lastPostId: params.lastTrendId,
      matchMode: 'contains',
      organizationId: params.organizationId,
      platform: keywordPlatform,
    });

    if (!match) {
      return null;
    }

    return {
      hashtags: [match.matchedKeyword]
        .filter(Boolean)
        .map((keyword) => this.helper.buildHashtag(keyword)),
      platform: params.platform,
      soundId: null,
      topic: match.matchedKeyword,
      trendId: match.postId,
      videoUrl: match.postUrl,
      viralScore: params.minViralScore,
    };
  }

  private toKeywordTriggerPlatform(
    platform: TrendPlatform,
  ): KeywordTriggerPlatform | null {
    if (platform === Platform.TWITTER || platform === Platform.INSTAGRAM) {
      return platform;
    }

    return null;
  }

  private digestUtcDateKey(): string {
    return new Date().toISOString().slice(0, 10);
  }
}
