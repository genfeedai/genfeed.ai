import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import { withLearningFenceEscalation } from '@api/collections/content-learning/services/learning-dependency.service';
import { OnboardingCreditGrantsService } from '@api/collections/credits/services/onboarding-credit-grants.service';
import { CreatePostDto } from '@api/collections/posts/dto/create-post.dto';
import { UpdatePostDto } from '@api/collections/posts/dto/update-post.dto';
import type { PostDocument } from '@api/collections/posts/post.schema';
import {
  admitAgentPost,
  isAgentPost,
} from '@api/collections/posts/services/agent-post-limit.util';
import {
  assertPublishTarget,
  assertValidChannelTargetSchedule,
  assertVisibilitySupported,
} from '@api/collections/posts/services/channel-target-schedule-validation.util';
import type { PostGenerationUpdateFields } from '@api/collections/posts/services/post-account-generation.types';
import {
  batchSchedulePosts,
  type PostBatchScheduleItem,
  type PostBatchScheduleResult,
  type PostBatchScheduleTarget,
} from '@api/collections/posts/services/post-batch-schedule.util';
import { assertPostCampaignMembership } from '@api/collections/posts/services/post-campaign-membership.util';
import { listPostContentMentions } from '@api/collections/posts/services/post-content-mentions.read';
import type { PostCreateInput } from '@api/collections/posts/services/post-create.types';
import { normalizePostDocument } from '@api/collections/posts/services/post-document-projection.util';
import type { GenerationPlaceholderOutcome } from '@api/collections/posts/services/post-generation-placeholder.util';
import {
  createPostIngredientLinks,
  flattenLoadedPostIngredients,
  orderedPostIngredientLinks,
} from '@api/collections/posts/services/post-ingredient-links.util';
import {
  createPostChildWithLearning,
  type GeneratedDraftEditScope,
  type PostLearningMutationContext,
  type PostLearningPatch,
  patchPostWithLearning,
  removePostWithLearning,
} from '@api/collections/posts/services/post-learning-mutation.util';
import { POST_SCALAR_FIELDS } from '@api/collections/posts/services/post-patch-write.util';
import { recordExternalPublicationWrite } from '@api/collections/posts/services/post-publication-capture.write';
import { linkExternalPublicationCredentialWrite } from '@api/collections/posts/services/post-publication-credential-link.write';
import {
  findPublicationInsight,
  listPublicationInsights,
} from '@api/collections/posts/services/post-publication-insights.read';
import { assertPublishingPaymentAdmission } from '@api/collections/posts/services/post-publishing-payment-admission.util';
import { assertNewPostReferences } from '@api/collections/posts/services/post-reference-scope.util';
import {
  needsScheduledPublishApproval,
  prepareScheduledPublishApproval,
} from '@api/collections/posts/services/post-schedule-approval.util';
import {
  assertStrategyCadenceAdmission,
  requiresStrategyCadenceAdmission,
} from '@api/collections/posts/services/post-strategy-cadence-admission.util';
import { queueYoutubePostUpload } from '@api/collections/posts/services/post-youtube-upload.util';
import { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import { PostLifecycleService, scopedWhere } from '@api/index';
import { CacheService } from '@api/services/cache/cache.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  BaseService,
  type PopulateInput,
} from '@api/shared/services/base/base.service';
import { buildWriteCacheTags } from '@api/shared/services/base/base-cache-tags.util';
import { pickDefinedFields } from '@api/shared/utils/object/pick-defined-fields.util';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import { TimezoneUtil } from '@api/shared/utils/timezone/timezone.util';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import {
  CredentialPlatform,
  type PersistedReviewDecision,
  PostFormat,
  PostVisibility,
  parsePlatform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  resolveDefaultTargetExecutionState,
  resolvePostVisibility,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  AgentContentMentionItem,
  PopulateOption,
} from '@genfeedai/contracts/interfaces';
import type {
  ExtensionPublicationCaptureInput,
  ExtensionPublicationCaptureResult,
  ExtensionPublicationCaptureScope,
} from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import type {
  LinkExternalPublicationCredentialInput,
  LinkExternalPublicationCredentialResult,
  PublicationInsight,
  PublicationInsightsQuery,
  PublicationInsightsScope,
} from '@genfeedai/contracts/interfaces/content/publication-insights.interface';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';

export type PostUpdateInput = Partial<UpdatePostDto> &
  PostGenerationUpdateFields & {
    agentStrategyId?: string;
    brandId?: string;
    organizationId?: string;
    platform?: CredentialPlatform;
    reviewDecision?: PersistedReviewDecision;
    reviewFeedback?: string;
    reviewedAt?: Date;
    targetSettings?: Prisma.InputJsonValue;
    userId?: string;
  };

const DEFAULT_POPULATE: PopulateOption[] = [
  PopulatePatterns.ingredientsMinimal,
  PopulatePatterns.credentialMinimal,
  PopulatePatterns.userMinimal,
  PopulatePatterns.brandMinimal,
];

@Traced()
@Injectable()
export class PostsService extends BaseService<
  PostDocument,
  CreatePostDto,
  UpdatePostDto
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly onboardingCreditGrantsService: OnboardingCreditGrantsService,
    @Optional() public readonly cacheService?: CacheService,
    @Optional() private readonly fileQueueService?: FileQueueService,
    @Optional()
    private readonly publishApprovalsService?: PublishApprovalsService,
    @Optional()
    private readonly scheduledPostWorkflowQueue?: ScheduledPostWorkflowQueueService,
    @Optional() private readonly postLifecycleService?: PostLifecycleService,
  ) {
    super(prisma, 'post', logger, undefined, cacheService);
  }

  async create(
    dto: PostCreateInput,
    populate: PopulateInput = DEFAULT_POPULATE,
    options: {
      isGenerationPlaceholder?: boolean;
      replacesDraftId?: string;
      skipsDailyPace?: boolean;
    } = {},
  ): Promise<PostDocument> {
    const dtoRecord = dto as unknown as Record<string, unknown>;
    const {
      campaign: _campaign,
      ingredients,
      tags,
      threadPosts: _threadPosts,
    } = dto;

    const linkedMedia = await assertNewPostReferences(this.prisma, dto);

    const prismaWriteData: Record<string, unknown> = {
      ...pickDefinedFields(dtoRecord, POST_SCALAR_FIELDS),
      ...(ingredients !== undefined &&
        ingredients.length > 0 && {
          ingredientLinks: createPostIngredientLinks(ingredients),
        }),
      ...(tags !== undefined && {
        tags: { connect: tags.map((id) => ({ id })) },
      }),
    };

    const isChild =
      typeof prismaWriteData.parentId === 'string' &&
      prismaWriteData.parentId.length > 0;
    let childTimezoneLog: string | undefined;
    const executionState = resolveDefaultTargetExecutionState({
      scheduledDate: dto.scheduledDate,
      targetExecutionState: dto.targetExecutionState,
    });
    const visibility = dto.visibility ?? PostVisibility.PUBLIC;
    prismaWriteData.targetExecutionState = executionState;
    prismaWriteData.visibility = visibility;
    assertPublishTarget(executionState, dto.credentialId, dto.platform);
    assertVisibilitySupported(visibility, dto.platform);
    await assertPostCampaignMembership(this.prisma, dto);
    await assertPublishingPaymentAdmission(this.prisma, prismaWriteData);
    if (executionState === TargetExecutionState.SCHEDULED) {
      // Choke point for #5193: every caller of `create()` that schedules a
      // standalone Post — POST /posts, replies, autopilot auto-publish, the
      // workflow Publish node, the legacy repeat scheduler — runs the same
      // channel contract check here instead of each hand-rolling its own
      // (previously divergent, previously text-only-only) platform rules.
      assertValidChannelTargetSchedule({
        caption: dto.description,
        category: dto.category,
        credentialId: dto.credentialId,
        ingredients: linkedMedia,
        platform: dto.platform,
        publishMode: 'scheduled',
        settings: dto.targetSettings as Record<string, unknown> | undefined,
        visibility,
      });
    }

    // Convert scheduledDate from user timezone to UTC if timezone is provided
    if (dto.scheduledDate && dto.timezone) {
      const convertedDate = TimezoneUtil.convertToUTC(
        new Date(dto.scheduledDate),
        dto.timezone,
      );

      const message = `Converting scheduledDate from ${dto.timezone} to UTC: ${dto.scheduledDate} → ${convertedDate.toISOString()}`;
      if (isChild) childTimezoneLog = message;
      else this.logger.log(message);

      prismaWriteData.scheduledDate = convertedDate;
    }

    if (isChild) {
      const child = await this.createChildPost(prismaWriteData, populate);
      if (childTimezoneLog) this.logger.log(childTimezoneLog);
      return child;
    }
    if (
      // A placeholder waits in PUBLISHING without content; nothing may send it.
      (!options.isGenerationPlaceholder &&
        needsScheduledPublishApproval(executionState)) ||
      isAgentPost(prismaWriteData) ||
      requiresStrategyCadenceAdmission(prismaWriteData)
    )
      return this.createAdmittedPost(
        prismaWriteData,
        populate,
        dto.userId,
        options,
      );
    return super.create(prismaWriteData as unknown as CreatePostDto, populate);
  }

  /**
   * The row, its cadence admission and its publish approval commit together, so
   * a refused schedule leaves no post behind. Dispatch waits for the commit.
   */
  private async createAdmittedPost(
    data: Record<string, unknown>,
    populate: PopulateInput,
    actorUserId?: string | null,
    options?: { replacesDraftId?: string; skipsDailyPace?: boolean },
  ): Promise<PostDocument> {
    const { created, request } = await this.prisma.$transaction(
      async (tx) => {
        await admitAgentPost(tx, data, options);
        if (requiresStrategyCadenceAdmission(data))
          await assertStrategyCadenceAdmission(tx, data);
        const post = await this.postLearningContext().createPost(
          tx,
          data,
          populate,
        );
        return {
          created: post,
          request: await prepareScheduledPublishApproval(
            {
              actorUserId,
              post,
              publishApprovalsService: this.publishApprovalsService,
            },
            tx,
          ),
        };
      },
      // The approval may have to measure the media first.
      { maxWait: 5000, timeout: 30_000 },
    );
    await this.invalidatePostMutationCache(created.organizationId);
    if (request) await this.scheduledPostWorkflowQueue?.enqueue(request);
    return created;
  }

  private async createChildPost(
    data: Record<string, unknown>,
    populate: PopulateInput,
  ): Promise<PostDocument> {
    const result = await withLearningFenceEscalation((fenceScope) =>
      this.prisma.$transaction((tx) =>
        createPostChildWithLearning(
          tx,
          this.postLearningContext(),
          data,
          populate,
          fenceScope,
        ),
      ),
    );
    await this.invalidatePostMutationCache(result.createdPost.organizationId);
    for (const emit of result.afterCommit) emit();
    return result.createdPost;
  }

  findOne(
    params: Record<string, unknown>,
    populate: PopulateInput = DEFAULT_POPULATE,
  ): Promise<PostDocument | null> {
    return super.findOne(params, populate).then((post) => {
      // Every route that opens, edits or deletes one post by id loads it here.
      if (post) assertPlatformAvailable(post.platform);
      return post;
    });
  }

  /**
   * Batch find posts by IDs with organization isolation.
   */
  async findByIds(
    ids: string[],
    organizationId: string,
    _populate: PopulateOption[] = [
      PopulatePatterns.ingredientsMinimal,
      PopulatePatterns.credentialMinimal,
    ],
  ): Promise<PostDocument[]> {
    if (!ids || ids.length === 0) {
      return [];
    }

    const stringIds = ids.map((id) => String(id));
    const orgId = String(organizationId);

    this.logger.debug('findByIds', {
      count: ids.length,
      organizationId: orgId,
    });

    const results = await this.prisma.post.findMany({
      where: scopedWhere(orgId, { id: { in: stringIds } }),
    });

    this.logger.debug('findByIds success', {
      found: results.length,
      requested: ids.length,
    });

    return results;
  }

  async listContentMentions(
    organizationId: string,
    brandId?: string | { in: string[] },
    limit = 50,
  ): Promise<AgentContentMentionItem[]> {
    return listPostContentMentions(this.prisma, organizationId, brandId, limit);
  }

  async patch(
    id: string,
    dto: PostUpdateInput,
    populate: PopulateInput = [
      { path: 'ingredients', populate: PopulatePatterns.metadataBasic },
      PopulatePatterns.credentialMinimal,
      PopulatePatterns.userMinimal,
      PopulatePatterns.brandMinimal,
    ],
    draftScope?: GeneratedDraftEditScope,
    actorUserId?: string | null,
  ): Promise<PostDocument> {
    if (!id) throw new ValidationException('Document ID is required');
    if (!dto || typeof dto !== 'object')
      throw new ValidationException('Update data is required');
    return this.applyPatch({ id, dto, populate, draftScope, actorUserId });
  }

  /**
   * Ends a generation run's own placeholder: the written text as a draft, or a
   * failure. The one way out of PUBLISHING besides the publisher's; answers
   * null and changes nothing once the row is anything but that placeholder.
   */
  async finishGenerationPlaceholder(
    id: string,
    organizationId: string,
    dto: PostUpdateInput & {
      targetExecutionState: GenerationPlaceholderOutcome;
    },
    populate: PopulateInput = [],
  ): Promise<PostDocument | null> {
    try {
      return await this.applyPatch({
        id,
        dto,
        populate,
        placeholder: { organizationId, outcome: dto.targetExecutionState },
      });
    } catch (error: unknown) {
      if (error instanceof NotFoundException) return null;
      throw error;
    }
  }

  private async applyPatch(patch: PostLearningPatch): Promise<PostDocument> {
    const context = this.postLearningContext();
    const result = await withLearningFenceEscalation((fenceScope) =>
      this.prisma.$transaction((tx) =>
        patchPostWithLearning(tx, context, patch, fenceScope),
      ),
    );
    const { updatedPost, currentPost, isPublishingPost } = result;
    await this.invalidatePostMutationCache(updatedPost.organizationId);
    for (const args of result.logs) this.logger.log(...args);
    for (const emit of result.afterCommit) emit();
    if (
      isPublishingPost &&
      updatedPost.targetExecutionState === TargetExecutionState.PUBLISHED &&
      currentPost?.targetExecutionState !== TargetExecutionState.PUBLISHED
    )
      await this.completePublishFirstPostMission(updatedPost);
    if (result.request)
      await this.scheduledPostWorkflowQueue?.enqueue(result.request);
    return updatedPost;
  }

  private postLearningContext(): PostLearningMutationContext {
    return {
      logger: this.logger,
      publishApprovalsService: this.publishApprovalsService,
      createPost: async (tx, data, populate) => {
        const include = this.populateToInclude(populate) as
          | Prisma.PostInclude
          | undefined;
        const row = await tx.post.create({
          data: this.normalizeData(data) as Prisma.PostCreateArgs['data'],
          ...(include ? { include } : {}),
        });
        return this.normalizeDocument(row);
      },
      readPost: async (tx, where, populate) => {
        const include = this.populateToInclude(populate) as
          | Prisma.PostInclude
          | undefined;
        const row = await tx.post.findFirst({
          ...(include ? { include } : {}),
          where: scopedWhere(where.organizationId, where),
        });
        return row ? this.normalizeDocument(row) : null;
      },
      writePost: async (tx, where, data, populate) => {
        const include = this.populateToInclude(populate) as
          | Prisma.PostInclude
          | undefined;
        const row = await tx.post.update({
          ...(include ? { include } : {}),
          where: scopedWhere(where.organizationId, where),
          data: this.normalizeData(data) as Prisma.PostUncheckedUpdateInput,
        });
        return this.normalizeDocument(row);
      },
    };
  }

  async recordExternalPublication(
    input: ExtensionPublicationCaptureInput,
    scope: ExtensionPublicationCaptureScope,
  ): Promise<ExtensionPublicationCaptureResult> {
    // The extension and agent path reports no conversation ids: thread
    // position is read from the provider, never from the caller, so a reply
    // reported here stands alone until its link is tracked.
    const result = await recordExternalPublicationWrite(
      this.prisma,
      input,
      scope,
    );
    if (result.created)
      await this.invalidatePostMutationCache(scope.organizationId);
    return result;
  }

  async getPublicationInsights(
    query: PublicationInsightsQuery,
    scope: PublicationInsightsScope,
  ): Promise<AggregatePaginateResult<PublicationInsight>> {
    return listPublicationInsights(this.prisma, query, scope);
  }

  async findPublicationInsightById(
    postId: string,
    scope: PublicationInsightsScope,
  ): Promise<PublicationInsight | null> {
    return findPublicationInsight(this.prisma, postId, scope);
  }

  async linkExternalPublicationCredential(
    input: LinkExternalPublicationCredentialInput,
    scope: PublicationInsightsScope,
  ): Promise<LinkExternalPublicationCredentialResult> {
    const result = await linkExternalPublicationCredentialWrite(
      this.prisma,
      input,
      scope,
    );
    await this.invalidatePostMutationCache(scope.organizationId);
    return result;
  }

  /**
   * Paths that write through Prisma directly skip BaseService's invalidation.
   * Reads scoped to an organization cache under its org-suffixed tags, so the
   * bare tags alone would leave that organization's post lists stale.
   */
  private async invalidatePostMutationCache(
    organizationId: string,
  ): Promise<void> {
    await this.cacheService?.invalidateByTags(
      buildWriteCacheTags(this.collectionName, organizationId),
    );
  }

  protected override normalizeDocument(document: unknown): PostDocument {
    return normalizePostDocument(flattenLoadedPostIngredients(document));
  }

  /**
   * `ingredients` is the API name for a post's media; storage is the ordered
   * `ingredientLinks` relation, so populating it loads the links in slide
   * order and `normalizeDocument` flattens them back to the media array.
   */
  protected override populateToInclude(
    populate: PopulateInput,
  ): Record<string, unknown> | undefined {
    if (populate === 'none') {
      return super.populateToInclude(populate);
    }
    const isIngredients = (option: string | PopulateOption): boolean =>
      (typeof option === 'string' ? option : option.path) === 'ingredients';
    const ingredientsOption = populate.find(isIngredients);
    const include = super.populateToInclude(
      populate.filter((option) => !isIngredients(option)),
    );
    if (!ingredientsOption) {
      return include;
    }
    return {
      ...include,
      ingredientLinks: this.ingredientLinksArgs(ingredientsOption),
    };
  }

  private ingredientLinksArgs(option: string | PopulateOption) {
    const selection = this.toRelationSelection(
      typeof option === 'string' ? { path: 'ingredients' } : option,
    );
    if (selection === true) {
      return orderedPostIngredientLinks();
    }
    const { where, ...ingredientArgs } = selection as {
      where?: Prisma.IngredientWhereInput;
    } & Prisma.IngredientDefaultArgs;
    return {
      ...(where ? { where: { ingredient: where } } : {}),
      ...orderedPostIngredientLinks(
        Object.keys(ingredientArgs).length > 0 ? ingredientArgs : true,
      ),
    };
  }

  /**
   * Schedule a batch of posts in a fixed number of round-trips instead of the
   * 2N–4N serial queries a `patch` per item used to cost. The planning and
   * write orchestration live in `post-batch-schedule.util`; this only hands it
   * the service collaborators it needs.
   */
  async batchSchedule(
    items: readonly PostBatchScheduleItem[],
    organizationId: string,
    target: PostBatchScheduleTarget,
    actorUserId: string,
  ): Promise<PostBatchScheduleResult> {
    return batchSchedulePosts(
      {
        actorUserId,
        cacheService: this.cacheService,
        cacheTags: buildWriteCacheTags(this.collectionName, organizationId),
        postLifecycleService: this.postLifecycleService,
        logger: this.logger,
        normalizeData: (data) =>
          this.normalizeData(data) as Record<string, unknown>,
        normalizeDocument: (document) => this.normalizeDocument(document),
        scheduledPostWorkflowQueue: this.scheduledPostWorkflowQueue,
        prisma: this.prisma,
        publishApprovalsService: this.publishApprovalsService,
      },
      items,
      organizationId,
      target,
    );
  }

  private async completePublishFirstPostMission(
    post: Pick<PostDocument, 'organizationId' | 'userId'>,
  ): Promise<void> {
    if (post.organizationId)
      await this.onboardingCreditGrantsService.completeMissions(
        post.organizationId,
        ['publish_first_post'],
        post.userId ?? undefined,
      );
  }

  @HandleErrors('get cached data', 'posts')
  async getCachedData(key: string): Promise<string | null> {
    return (await this.cacheService?.get<string>(key)) ?? null;
  }

  @HandleErrors('set cached data', 'posts')
  async setCachedData(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<void> {
    await this.cacheService?.set(key, value, { ttl: ttlSeconds });
  }

  /**
   * Handle YouTube post upload for all statuses (UNLISTED, PUBLIC, PRIVATE, SCHEDULED)
   */
  @HandleErrors('handle YouTube post', 'posts')
  async handleYoutubePost(post: PostDocument): Promise<void> {
    await queueYoutubePostUpload(
      {
        fileQueueService: this.fileQueueService,
        logger: this.logger,
        patch: (id, dto) => this.patch(id, dto),
        prisma: this.prisma,
      },
      post,
    );
  }

  /**
   * Count posts matching filter
   */
  async count(
    organizationId: string,
    filter: Prisma.PostWhereInput = {},
  ): Promise<number> {
    return this.prisma.post.count({
      where: scopedWhere(organizationId, filter),
    });
  }

  /** Creates a thread of posts linked by parent and child relationships. */
  @HandleErrors('create thread', 'posts')
  async createThread(
    threadPosts: PostCreateInput[],
    populate: PopulateOption[] = DEFAULT_POPULATE,
  ): Promise<PostDocument[]> {
    const createdPosts: PostDocument[] = [];

    if (threadPosts.length === 0) {
      return createdPosts;
    }

    // Create root post first (index 0)
    const { parentId: _rootParentId, ...rootPostWithoutParent } =
      threadPosts[0];
    const rootPostDto = {
      ...rootPostWithoutParent,
      format: PostFormat.THREAD,
      order: 0,
      parentId: undefined,
    };

    const rootPost = await this.create(rootPostDto, populate);
    createdPosts.push(rootPost);
    const rootPostId = rootPost.id;

    for (let i = 1; i < threadPosts.length; i++) {
      const { parentId: _parentId, ...postWithoutParent } = threadPosts[i];

      const postDto = {
        ...postWithoutParent,
        format: PostFormat.THREAD,
        order: i,
        parentId: rootPostId,
      };

      const createdPost = await this.create(postDto, populate);
      createdPosts.push(createdPost);
    }

    return createdPosts;
  }

  /**
   * Get all children of a post.
   */
  @HandleErrors('get post children', 'posts')
  async getChildren(
    parentId: string,
    organizationId: string,
    _populate: PopulateOption[] = DEFAULT_POPULATE,
    limit: number = 100,
  ): Promise<PostDocument[]> {
    const safeLimit = Math.min(limit, 500);

    const children = await this.prisma.post.findMany({
      orderBy: { order: 'asc' },
      take: safeLimit,
      where: scopedWhere(organizationId, { parentId }),
    });

    return children;
  }

  /**
   * Find the root post of a thread.
   *
   * Uses a single recursive CTE to traverse the full parent chain in one
   * database round-trip, eliminating the N+1 query from the previous
   * while-loop implementation.
   */
  @HandleErrors('find root post', 'posts')
  async findRootPost(
    postId: string,
    populate: PopulateOption[] = [],
    maxDepth: number = 100,
  ): Promise<PostDocument | null> {
    const requestedMaxDepth = Number.isFinite(maxDepth)
      ? Math.trunc(maxDepth)
      : 100;
    const safeMaxDepth = Math.min(Math.max(requestedMaxDepth, 1), 500);
    const ancestors = await runHandledRawSql(
      'checked-records',
      () => this.prisma.$queryRaw<
        Array<{ depth: number; id: string; parentId: string | null }>
      >`
      WITH RECURSIVE ancestors AS (
        SELECT id, "parentId", 1 AS depth
        FROM "posts"
        WHERE id = ${postId} AND "isDeleted" = false
        UNION ALL
        SELECT p.id, p."parentId", a.depth + 1
        FROM "posts" p
        INNER JOIN ancestors a ON p.id = a."parentId"
        WHERE p."isDeleted" = false AND a.depth <= ${safeMaxDepth}
      )
      SELECT id, "parentId", depth FROM ancestors
      ORDER BY depth ASC
      LIMIT ${safeMaxDepth + 1}
    `,
    );

    if (!ancestors || ancestors.length === 0) {
      return null;
    }

    if (ancestors.length > safeMaxDepth) {
      this.logger.error('Max depth exceeded in findRootPost', {
        depth: ancestors.length,
        maxDepth: safeMaxDepth,
        postId,
      });
      throw new BadRequestException(
        `Max hierarchy depth (${safeMaxDepth}) exceeded for post ${postId}`,
      );
    }

    const rootRow = ancestors.find((a) => a.parentId === null);
    if (!rootRow) {
      return this.findOne({ id: postId }, populate);
    }

    return this.findOne({ id: rootRow.id }, populate);
  }

  /**
   * Add a reply to an existing post (thread reply)
   */
  @HandleErrors('add thread reply', 'posts')
  async addThreadReply(
    parentId: string,
    dto: PostCreateInput,
    populate: PopulateOption[] = DEFAULT_POPULATE,
  ): Promise<PostDocument> {
    const parentPost = await this.findOne({ id: parentId });
    if (!parentPost) {
      throw new Error(`Parent post with ID ${parentId} not found`);
    }

    const rootPost = await this.findRootPost(parentId);
    if (!rootPost) {
      throw new Error(
        `Could not find root post for thread starting from ${parentId}`,
      );
    }

    const rootPostId = rootPost.id.toString();

    if (rootPost.format !== PostFormat.THREAD) {
      await this.patch(rootPostId, { format: PostFormat.THREAD }, []);
    }

    const childrenCount = await this.prisma.post.count({
      where: scopedWhere(parentPost.organizationId, { parentId: rootPostId }),
    });

    const { parentId: _parentId, ...dtoWithoutParent } = dto;

    const replyDto = {
      ...dtoWithoutParent,
      format: PostFormat.THREAD,
      order: childrenCount + 1,
      parentId: rootPostId,
    };

    return this.create(replyDto, populate);
  }

  /**
   * Create a remix version of an existing post for A/B testing
   */
  @HandleErrors('create remix post', 'posts')
  async createRemix(
    originalPostId: string,
    newDescription: string,
    dto: {
      brandId: string;
      label?: string;
      organizationId: string;
      userId: string;
    },
    populate: PopulateOption[] = DEFAULT_POPULATE,
  ): Promise<PostDocument> {
    const originalPost = await this.findOne(
      scopedWhere(dto.organizationId, { id: originalPostId }),
      populate,
    );
    if (!originalPost) {
      throw new Error(`Original post with ID ${originalPostId} not found`);
    }

    const ingredientIds = (
      originalPost.ingredients as unknown as ({ id?: string } | string)[]
    )?.map((ing) => {
      if (typeof ing === 'object' && ing.id) {
        return ing.id;
      }
      return String(ing);
    });

    const credentialId = originalPost.credentialId ?? undefined;
    const tagIds = Array.isArray(originalPost.tags)
      ? originalPost.tags.flatMap((tag) => {
          if (typeof tag === 'string') {
            return [tag];
          }
          if (
            tag &&
            typeof tag === 'object' &&
            typeof (tag as { id?: unknown }).id === 'string'
          ) {
            return [(tag as { id: string }).id];
          }
          return [];
        })
      : undefined;

    const remixDto = {
      brandId: dto.brandId,
      category: originalPost.category as PostCreateInput['category'],
      credentialId,
      description: newDescription,
      ingredients: ingredientIds || [],
      isAnalyticsEnabled: originalPost.isAnalyticsEnabled,
      isShareToFeedSelected: originalPost.isShareToFeedSelected,
      label: dto.label || `Remix: ${originalPost.label || 'Untitled'}`,
      organizationId: dto.organizationId,
      originalPostId,
      platform: parsePlatform(originalPost.platform) ?? undefined,
      targetExecutionState: TargetExecutionState.DRAFT,
      tags: tagIds,
      timezone: originalPost.timezone || 'UTC',
      userId: dto.userId,
      visibility: resolvePostVisibility(originalPost.visibility),
    } satisfies PostCreateInput;

    return this.create(remixDto, populate);
  }

  /**
   * Get all posts in a thread (from root to leaves).
   */
  @HandleErrors('get full thread', 'posts')
  async getFullThread(
    postId: string,
    organizationId: string,
    populate: PopulateOption[] = DEFAULT_POPULATE,
    maxPosts: number = 500,
  ): Promise<PostDocument[]> {
    const post = await this.findOne(
      scopedWhere(organizationId, { id: postId }),
      populate,
    );
    if (!post) {
      return [];
    }

    const rootPost = await this.findRootPost(postId, populate);
    if (!rootPost) {
      return [post];
    }

    const allPosts: PostDocument[] = [rootPost];
    const queue: PostDocument[] = [rootPost];
    const visited = new Set<string>();
    visited.add(rootPost.id.toString());

    while (queue.length > 0 && allPosts.length < maxPosts) {
      const current = queue.shift();
      if (!current) {
        continue;
      }

      const currentId = String(
        (current.id as string | undefined) ??
          (current as unknown as { id: string }).id,
      );

      const children = await this.prisma.post.findMany({
        orderBy: { order: 'asc' },
        take: maxPosts - allPosts.length,
        where: scopedWhere(organizationId, { parentId: currentId }),
      });

      for (const child of children) {
        const childId = String(child.id);
        if (visited.has(childId)) {
          this.logger.warn('Cycle detected in thread traversal', {
            childId,
            parentId: currentId,
          });
          continue;
        }

        visited.add(childId);
        allPosts.push(child);
        queue.push(child);

        if (allPosts.length >= maxPosts) {
          this.logger.warn('Max posts limit reached in getFullThread', {
            limit: maxPosts,
            postId,
          });
          break;
        }
      }
    }

    return allPosts;
  }

  /**
   * Override remove to implement cascade soft deletion
   */
  @HandleErrors('remove post with cascade', 'posts')
  async remove(id: string): Promise<PostDocument | null> {
    if (!id) {
      throw new Error('Post ID is required');
    }

    const result = await withLearningFenceEscalation((fenceScope) =>
      this.prisma.$transaction((tx) =>
        removePostWithLearning(tx, this.postLearningContext(), id, fenceScope),
      ),
    );
    if (!result) {
      this.logger.warn(`Post ${id} not found for deletion`);
      return null;
    }
    await this.invalidatePostMutationCache(result.deletedPost.organizationId);
    for (const emit of result.afterCommit) emit();
    this.logger.log('Post soft deleted successfully', {
      childrenDeleted: result.childrenDeleted,
      id,
    });
    return result.deletedPost;
  }
}
