import {
  assertPlatformAvailable,
  hiddenYoutubePostFilters,
} from '@api/action-origin/youtube-app-only.policy';
import { POST_LIST_INCLUDE } from '@api/collections/posts/constants/post-list-include.constant';
import { orderedPostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { InheritedRouteAccess } from '@api/helpers/decorators/scopes/inherited-route-access.decorator';
import { RefusePartnerKeys } from '@api/helpers/decorators/scopes/refuse-partner-keys.decorator';
import { UnclaimedAgentAccess } from '@api/helpers/guards/api-key/unclaimed-agent-access.decorator';
/**
 * PostsController - CRUD operations for posts
 * Handles: POST /, GET /, GET /:postId, PATCH /:postId, DELETE /:postId
 *
 * All other operations (generate, batch, thread, reply, enhance)
 * are in PostsOperationsController
 */

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { ContentEvaluationProjectionService } from '@api/collections/evaluations/services/content-evaluation-projection.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { CreatePostDto } from '@api/collections/posts/dto/create-post.dto';
import { PostsQueryDto } from '@api/collections/posts/dto/posts-query.dto';
import { UpdatePostDto } from '@api/collections/posts/dto/update-post.dto';
import { createPost } from '@api/collections/posts/handlers/post-create.handler';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostAnalyticsService } from '@api/collections/posts/services/post-analytics.service';
import {
  assertPostCreatableInExecutionState,
  assertPostExecutionTransition,
  storedExecutionState,
} from '@api/collections/posts/services/post-execution-transition.util';
import {
  NOT_LIVE_WHERE,
  PUBLISHED_AND_LIVE_WHERE,
  postRollupExecutionStateFilter,
} from '@api/collections/posts/services/post-provider-draft.filter';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { BrandScopeQueryDto } from '@api/helpers/dto/brand-scope-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import {
  API_KEY_POST_CREATION_SCOPES,
  API_KEY_POST_READ_SCOPES,
  assertApiKeyPublishingScope,
} from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnBadRequest,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { QuotaService } from '@api/services/quota/quota.service';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import { ApiKeyScope, TargetExecutionState } from '@genfeedai/contracts';
import {
  postVisibilityReadFilter,
  resolveDefaultTargetExecutionState,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { PostListSerializer, PostSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Optional,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@OrganizationModule('publishing')
@Controller('posts')
@UseGuards(RolesGuard)
@InheritedRouteAccess({
  patch: applyDecorators(
    RequiredScopes(...API_KEY_POST_CREATION_SCOPES),
    RefusePartnerKeys(),
  ),
  remove: applyDecorators(
    RequiredScopes(ApiKeyScope.POSTS_SCHEDULE),
    RefusePartnerKeys(),
  ),
})
export class PostsController extends BaseCRUDController<
  PostDocument,
  CreatePostDto,
  UpdatePostDto,
  PostsQueryDto
> {
  constructor(
    private readonly activityRecorder: ActivityRecorderService,
    private readonly credentialsService: CredentialsService,
    private readonly ingredientsService: IngredientsService,
    private readonly quotaService: QuotaService,
    private readonly postAnalyticsService: PostAnalyticsService,
    public readonly postsService: PostsService,
    public readonly loggerService: LoggerService,
    @Optional()
    private readonly evaluationProjection?: ContentEvaluationProjectionService,
  ) {
    super(loggerService, postsService, PostSerializer, 'Post', [
      'ingredients',
      'credential',
    ]);
  }

  @Post()
  @UnclaimedAgentAccess()
  @RequiredScopes(
    ApiKeyScope.POSTS_DRAFT,
    ApiKeyScope.POSTS_SCHEDULE,
    ApiKeyScope.POSTS_PUBLISH,
  )
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createPostDto: CreatePostDto,
  ): Promise<JsonApiSingleResponse> {
    const executionState = resolveDefaultTargetExecutionState({
      scheduledDate: createPostDto.scheduledDate,
      targetExecutionState: createPostDto.targetExecutionState,
    });
    assertPostCreatableInExecutionState(executionState);
    assertApiKeyPublishingScope(
      user,
      executionState === TargetExecutionState.DRAFT
        ? 'draft'
        : executionState === TargetExecutionState.SCHEDULED
          ? 'schedule'
          : 'publish',
    );

    try {
      const data = await createPost({
        createPostDto,
        dependencies: {
          activityRecorder: this.activityRecorder,
          credentialsService: this.credentialsService,
          ingredientsService: this.ingredientsService,
          loggerService: this.loggerService,
          postsService: this.postsService,
          quotaService: this.quotaService,
        },
        identity: user,
      });

      return serializeSingle(request, this.serializer, data);
    } catch (error: unknown) {
      if (error instanceof Error && 'response' in error) {
        const response = (error as { response?: unknown }).response;
        return returnBadRequest(
          typeof response === 'string' ||
            (response !== null && typeof response === 'object')
            ? (response as string | Record<string, unknown>)
            : 'Bad request',
        );
      }
      throw error;
    }
  }

  /** The editor, not the post's author, is who approves what an edit schedules. */
  protected override patchEntity(
    id: string,
    updateDto: UpdatePostDto,
    user: User,
  ): Promise<PostDocument> {
    return this.postsService.patch(
      id,
      updateDto,
      this.getPopulateFields(),
      undefined,
      user.userId ?? user.id,
    );
  }

  protected override assertPatchAllowed(
    user: User,
    existing: PostDocument,
    updateDto: Partial<UpdatePostDto>,
  ): void {
    const existingStatus = storedExecutionState(existing.targetExecutionState);
    const nextStatus = updateDto.targetExecutionState ?? existingStatus;
    const isOpenState = (state: TargetExecutionState) =>
      state === TargetExecutionState.DRAFT ||
      state === TargetExecutionState.SCHEDULED;
    const changesPublishState =
      !isOpenState(existingStatus) || !isOpenState(nextStatus);
    const changesScheduleIntent =
      !changesPublishState &&
      (existingStatus === TargetExecutionState.SCHEDULED ||
        nextStatus === TargetExecutionState.SCHEDULED ||
        updateDto.scheduledDate !== undefined);
    assertApiKeyPublishingScope(
      user,
      changesPublishState
        ? 'publish'
        : changesScheduleIntent
          ? 'schedule'
          : 'draft',
    );
    assertPostExecutionTransition(existingStatus, nextStatus, 'editor');
  }

  /**
   * Override buildFindAllQuery for custom Posts aggregation
   * Includes ingredients array with metadata and credential lookups
   */
  public buildFindAllQuery(user: User, query: PostsQueryDto) {
    const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);

    const adminFilter = CollectionFilterUtil.buildAdminFilter(user, query);

    const dateFilter: Record<string, unknown> = {};
    if (query.startDate || query.endDate) {
      dateFilter.scheduledDate = {};

      if (query.startDate) {
        // @ts-expect-error TS2571
        (dateFilter as Record<string, unknown>).scheduledDate.gte = new Date(
          query.startDate,
        );
      }

      if (query.endDate) {
        // @ts-expect-error TS2571
        (dateFilter as Record<string, unknown>).scheduledDate.lte = new Date(
          query.endDate,
        );
      }
    }

    const matchFilter: Record<string, unknown> = {
      ...(adminFilter ?? CollectionFilterUtil.buildOwnershipFilter(user)),
      isDeleted,
      ...dateFilter,
      // Only show parent posts (not children/replies)
      parentId: null,
    };

    // Members may narrow to a brand/org (preferred over nested relationship lists).
    // Superadmin already gets these via adminFilter when present.
    if (!adminFilter && (query.brandId || query.organizationId)) {
      const scope = CollectionFilterUtil.resolveAuthorizedTenantQuery(
        query,
        user,
        false,
      );
      if (scope.brandId) {
        matchFilter.brandId = scope.brandId;
      }
      if (scope.organizationId) {
        matchFilter.organizationId = scope.organizationId;
      }
    }

    // A brand-restricted API key lists only its own brands' posts (#9130).
    if (!matchFilter.brandId) {
      Object.assign(matchFilter, brandRestrictionWhere(user));
    }

    if (query.source) matchFilter.source = query.source;

    if (query.platform) {
      // An outside caller asking for YouTube by name is refused, not shown an empty list.
      assertPlatformAvailable(query.platform);
      matchFilter.platform = query.platform;
    }

    const executionState = query.executionState;
    // Leave YouTube out for an outside caller; a post with no platform stays in
    // unless its channel is on YouTube.
    const axisFilters: Record<string, unknown>[] = hiddenYoutubePostFilters();
    // A provider draft reads `published` but is not a live post, so it is
    // listed as a draft and never counted as posted.
    if (executionState) {
      axisFilters.push(postRollupExecutionStateFilter(executionState));
    } else if (query.publicationState) {
      axisFilters.push(
        query.publicationState === 'posted'
          ? PUBLISHED_AND_LIVE_WHERE
          : NOT_LIVE_WHERE,
      );
    }

    if (query.visibility) {
      axisFilters.push(postVisibilityReadFilter(query.visibility));
    }
    if (query.reviewState === 'pending') {
      // Matches isPostAwaitingReview. Unset decisions are persisted as null.
      axisFilters.push({
        reviewDecision: null,
        OR: [{ reviewItemId: { not: '' } }, { reviewTurboRunId: { not: '' } }],
      });
    }
    if (axisFilters.length > 0) {
      matchFilter.AND = axisFilters;
    }

    if (query.credentialId) {
      matchFilter.credentialId = query.credentialId;
    }

    if (query.agentStrategyId) {
      matchFilter.agentStrategyId = query.agentStrategyId;
    }

    if (query.campaignId) {
      matchFilter.campaignId = query.campaignId;
    }

    return {
      include: POST_LIST_INCLUDE,
      orderBy: handleQuerySort(query.sort),
      where: matchFilter,
    };
  }

  @Get()
  @UnclaimedAgentAccess()
  @RequiredScopes(...API_KEY_POST_READ_SCOPES)
  // No @RolesDecorator here: the posts list backs normal-user surfaces (e.g. the
  // brand calendar). `buildFindAllQuery` already scopes results to the caller via
  // `buildOwnershipFilter` (the current organization's posts) or, for superadmins
  // passing explicit org/brand params, `buildAdminFilter`. The class-level RolesGuard still
  // enforces org membership. The prior `@RolesDecorator('superadmin')` was a
  // carried-over migration artifact that 403'd every non-superadmin (#1223).
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: PostsQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };
    const aggregate = this.buildFindAllQuery(user, query);
    const data = await this.postsService.findAll(aggregate, options);
    return serializeCollection(
      request,
      PostListSerializer,
      (await this.evaluationProjection?.attachToPage(data, {
        brandId: tenant.isOrganizationOverride ? tenant.brandId : user.brandId,
        contentType: 'post',
      })) ?? data,
    );
  }

  @Get(':postId')
  @UnclaimedAgentAccess()
  @RequiredScopes(...API_KEY_POST_READ_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('postId') postId: string,
    @Query() query: BrandScopeQueryDto = {},
  ): Promise<JsonApiSingleResponse> {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    // The editor needs the selected account and media metadata for preview
    // and provider-specific duration checks.
    const pipeline = {
      include: {
        credential: {
          select: {
            id: true,
            platform: true,
            externalHandle: true,
            externalName: true,
            externalAvatar: true,
            label: true,
            isConnected: true,
          },
        },
        ingredientLinks: orderedPostIngredientLinks(
          { include: { metadata: true } },
          { organizationId: tenant.organizationId },
        ),
      },
      where: {
        id: postId,
        organizationId: tenant.organizationId,
        isDeleted: false,
      },
    };

    // Execute aggregation using service method
    const result = await this.postsService.findAll(pipeline, {
      pagination: false,
    });

    if (!result.docs || result.docs.length === 0) {
      throw new HttpException(
        {
          detail: 'Post not found',
          title: `Post ${postId} not found`,
        },
        HttpStatus.NOT_FOUND,
      );
    }

    const post = result.docs[0];
    assertPlatformAvailable(post.platform);

    // Check organization access
    if (post.organizationId.toString() !== tenant.organizationId.toString()) {
      throw new HttpException(
        {
          detail: 'You do not have access to this post',
          title: 'Access denied',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    // Fetch all children of this post, sorted by order
    const children = await this.postsService.getChildren(
      postId,
      tenant.organizationId,
      [
        PopulatePatterns.ingredientsMinimal,
        PopulatePatterns.credentialMinimal,
        PopulatePatterns.userMinimal,
        PopulatePatterns.brandMinimal,
      ],
    );

    // Fetch analytics summary for this post (non-blocking, returns null on error)
    let analytics = null;
    try {
      analytics = await this.postAnalyticsService.getPostAnalyticsSummary(
        postId,
        tenant.organizationId,
      );
    } catch (error: unknown) {
      this.loggerService.warn(
        `Failed to fetch analytics for post ${postId}: ${(error as Error)?.message}`,
      );
    }

    // Attach children and analytics to the post object
    // Also flatten analytics fields for convenience (Ingredient metadata pattern)
    const postWithChildren = {
      ...post,
      analytics,
      children,
      // Flatten analytics for easier frontend access
      ...(analytics
        ? {
            avgEngagementRate: analytics.avgEngagementRate,
            totalComments: analytics.totalComments,
            totalLikes: analytics.totalLikes,
            totalSaves: analytics.totalSaves,
            totalShares: analytics.totalShares,
            totalViews: analytics.totalViews,
          }
        : {}),
    };

    return serializeSingle(
      request,
      this.serializer,
      (await this.evaluationProjection?.attachToItem(postWithChildren, {
        brandId: tenant.isOrganizationOverride ? tenant.brandId : user.brandId,
        contentType: 'post',
      })) ?? postWithChildren,
    );
  }
}
