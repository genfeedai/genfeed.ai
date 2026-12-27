import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { assertMayPublish } from '@api/authorization/brand-access/assert-may-publish.util';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { CreatePostDto } from '@api/collections/posts/dto/create-post.dto';
import { CreateRemixPostDto } from '@api/collections/posts/dto/create-remix-post.dto';
import { PostsBatchDto } from '@api/collections/posts/dto/posts-batch.dto';
import { assertPostBrandAccess } from '@api/collections/posts/services/post-draft-scope.util';
import { PostGenerationService } from '@api/collections/posts/services/post-generation.service';
import { resolveThreadReplyTarget } from '@api/collections/posts/services/post-thread-target.util';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import {
  API_KEY_POST_CREATION_SCOPES,
  API_KEY_POST_DRAFTING_SCOPES,
  assertApiKeyPostStatusPublishingScope,
  assertApiKeyPublishingScope,
} from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import {
  returnBadRequest,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { QuotaService } from '@api/services/quota/quota.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  ApiKeyScope,
  IngredientCategory,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { resolveDefaultTargetExecutionState } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { PostListSerializer, PostSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@OrganizationModule('publishing')
@Controller('posts')
@UseGuards(RolesGuard)
export class PostsOperationsController {
  private readonly serializer = PostSerializer;
  constructor(
    private readonly activityRecorder: ActivityRecorderService,
    private readonly brandAccess: BrandAccessService,
    private readonly credentialsService: CredentialsService,
    private readonly ingredientsService: IngredientsService,
    private readonly logger: LoggerService,
    private readonly postGenerationService: PostGenerationService,
    private readonly postsService: PostsService,
    private readonly quotaService: QuotaService,
  ) {}

  private getBadRequestResponse(
    response: unknown,
  ): string | Record<string, unknown> {
    return typeof response === 'string'
      ? response
      : typeof response === 'object' && response !== null
        ? (response as Record<string, unknown>)
        : { detail: 'Bad request' };
  }

  private normalizeIngredientCategory(
    value: unknown,
  ): IngredientCategory | undefined {
    return Object.values(IngredientCategory).find(
      (category) => category === value,
    );
  }

  private getPostCategoryFromIngredient(
    ingredient: {
      category?: unknown;
    } | null,
  ): PostCategory {
    switch (this.normalizeIngredientCategory(ingredient?.category)) {
      case IngredientCategory.IMAGE:
        return PostCategory.IMAGE;
      case IngredientCategory.VIDEO:
        return PostCategory.VIDEO;
      default:
        return PostCategory.TEXT;
    }
  }

  private async resolveThreadReplyIngredients(
    ingredientIds: string[] | undefined,
    organizationId: string,
  ): Promise<{
    firstIngredient: Awaited<ReturnType<IngredientsService['findOne']>>;
    ingredientIds: string[];
  }> {
    let firstIngredient: Awaited<ReturnType<IngredientsService['findOne']>> =
      null;
    const resolvedIds: string[] = [];

    for (const ingredientId of ingredientIds ?? []) {
      const ingredient = await this.ingredientsService.findOne({
        id: ingredientId,
        organizationId,
      });
      if (!ingredient) {
        throw new HttpException(
          {
            detail:
              'Ingredient not found or does not belong to your organization',
            title: `Ingredient ${ingredientId.toString()} not found`,
          },
          HttpStatus.NOT_FOUND,
        );
      }

      resolvedIds.push(ingredientId);
      firstIngredient ??= ingredient;
    }
    return { firstIngredient, ingredientIds: resolvedIds };
  }

  @AssignedBrandsOnly()
  @Patch('batch')
  @RequiredScopes(ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async batchUpdate(
    @Req() request: Request,
    @Body() dto: PostsBatchDto,
    @CurrentUser() user: User,
  ) {
    assertApiKeyPublishingScope(user, 'schedule');

    try {
      // Validate credential
      const credential = await this.credentialsService.findOneSelect(
        {
          id: dto.credentialId,
          isConnected: true,
          organizationId: user.organizationId,
          ...brandRestrictionWhere(user),
        },
        { platform: true },
      );

      if (!credential) {
        throw new HttpException(
          {
            detail:
              'The specified credential does not exist or is not connected',
            title: 'Credential not found',
          },
          HttpStatus.NOT_FOUND,
        );
      }
      assertPlatformAvailable(credential.platform);

      // Ingredient ids are still validated up front — the batch write only
      // attaches ingredients the caller's organization actually owns.
      const ingredientIds = dto.items
        .filter((t) => t.ingredientId)
        .map((t) => t.ingredientId as string);

      const ingredients =
        ingredientIds.length > 0
          ? await this.ingredientsService.findByIds(
              ingredientIds,
              user.organizationId,
            )
          : [];
      const ingredientSet = new Set(ingredients.map((i) => i.id.toString()));

      // An `ingredientId` the caller's organization doesn't own must not
      // silently become "no media" and still get scheduled (#5193) — that
      // turns a caller's mistake (typo'd id, an id from another org) into a
      // media-less post on whatever platform they targeted. Drop the whole
      // item instead of just the id.
      const unresolvedIngredientPostIds = dto.items
        .filter(
          (item) => item.ingredientId && !ingredientSet.has(item.ingredientId),
        )
        .map((item) => String(item.postId));
      const unresolvedIngredientPostIdSet = new Set(
        unresolvedIngredientPostIds,
      );
      const schedulableItems = dto.items.filter(
        (item) => !unresolvedIngredientPostIdSet.has(String(item.postId)),
      );

      // One scoped read + one transaction for the whole batch, replacing the
      // per-item `patch` loop (2–4 sequential round-trips each).
      const {
        invalidTargetPostIds,
        missingPostIds,
        posts: updatedPosts,
      } = await this.postsService.batchSchedule(
        schedulableItems.map((item) => ({
          ingredientIds:
            item.ingredientId && ingredientSet.has(item.ingredientId)
              ? [item.ingredientId]
              : [],
          postId: String(item.postId),
          scheduledDate: String(item.scheduledDate),
          text: item.text,
          timezone: item.timezone,
        })),
        user.organizationId.toString(),
        {
          credentialId: dto.credentialId,
          platform: String(credential.platform),
        },
        user.id,
      );

      if (unresolvedIngredientPostIds.length > 0) {
        this.logger.warn('Skipped posts with an unresolved ingredient id', {
          count: unresolvedIngredientPostIds.length,
          postIds: unresolvedIngredientPostIds,
        });
      }
      if (missingPostIds.length > 0) {
        this.logger.warn('Skipped posts not found in organization', {
          count: missingPostIds.length,
          postIds: missingPostIds,
        });
      }
      if (invalidTargetPostIds.length > 0) {
        this.logger.warn('Skipped posts that failed channel validation', {
          count: invalidTargetPostIds.length,
          postIds: invalidTargetPostIds,
        });
      }

      // One transaction for every scheduled post's activity.
      await this.activityRecorder.recordMany(
        updatedPosts.map((updatedPost) => ({
          brandId: user.brandId,
          entityId: updatedPost.id,
          entityModel: ActivityEntityModel.POST,
          key: ActivityKey.VIDEO_SCHEDULED,
          organizationId: user.organizationId,
          source: ActivitySource.SCRIPT,
          userId: user.userId ?? user.id,
          value: (updatedPost.id as string).toString(),
        })),
      );

      return serializeCollection(request, PostListSerializer, {
        docs: updatedPosts,
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to batch schedule tweets', error);
      throw new HttpException(
        {
          detail:
            (error as Error)?.message ||
            'An error occurred while scheduling tweets',
          title: 'Failed to schedule tweets',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post(':postId/replies')
  @RequiredScopes(...API_KEY_POST_CREATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async addThreadReply(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('postId') postId: string,
    @Body() createPostDto: CreatePostDto,
  ): Promise<JsonApiSingleResponse> {
    if (createPostDto.brandId) {
      await assertPostBrandAccess(
        this.postsService.prisma,
        createPostDto.brandId,
        user.organizationId,
      );
      user = { ...user, brandId: createPostDto.brandId };
    }
    const requestedExecutionState = resolveDefaultTargetExecutionState({
      scheduledDate: createPostDto.scheduledDate,
      targetExecutionState: createPostDto.targetExecutionState,
    });
    assertApiKeyPostStatusPublishingScope(user, requestedExecutionState);
    if (requestedExecutionState !== TargetExecutionState.DRAFT) {
      await assertMayPublish(this.brandAccess, user, request);
    }
    const parentId = postId;
    try {
      const parentPost = await this.postsService.findOne({ id: parentId });
      if (!parentPost) {
        throw new HttpException(
          {
            detail: 'Parent post not found',
            title: `Parent post ${parentId} not found`,
          },
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        parentPost.organizationId !== user.organizationId ||
        (createPostDto.brandId && parentPost.brandId !== user.brandId)
      ) {
        throw new HttpException(
          {
            detail: 'You do not have access to this post',
            title: 'Access denied',
          },
          HttpStatus.FORBIDDEN,
        );
      }

      const { credential, credentialPlatform, replyCredentialId } =
        await resolveThreadReplyTarget({
          dto: createPostDto,
          parentPost,
          identity: user,
          credentialsService: this.credentialsService,
          requestedExecutionState,
        });
      // Text-only-platform and media-kind checks used to be hardcoded here
      // (THREADS/TWITTER only, drifted from `post-create.handler.ts`'s own
      // set). `postsService.addThreadReply()` routes through `create()`,
      // which now runs the channel contract every scheduling path shares
      // (#5193).
      const { firstIngredient, ingredientIds } =
        await this.resolveThreadReplyIngredients(
          createPostDto.ingredients,
          user.organizationId,
        );

      if (
        credential &&
        requestedExecutionState !== TargetExecutionState.DRAFT
      ) {
        await this.quotaService.verifyQuota(credential, user.organizationId);
      }

      const data = await this.postsService.addThreadReply(parentId, {
        ...createPostDto,
        brandId: parentPost.brandId ?? user.brandId,
        category:
          createPostDto.category ??
          this.getPostCategoryFromIngredient(firstIngredient),
        credentialId: replyCredentialId,
        description: createPostDto.description || credential?.description || '',
        ingredients: ingredientIds,
        label:
          createPostDto.label?.trim() ||
          credential?.label ||
          (createPostDto.description?.trim()
            ? this.postGenerationService.extractLabelFromTweet(
                createPostDto.description.trim(),
              )
            : ''),
        organizationId: firstIngredient?.organizationId ?? user.organizationId,
        platform: credentialPlatform,
        publicationDate: createPostDto.publicationDate,
        scheduledDate: createPostDto.scheduledDate,
        targetExecutionState: requestedExecutionState,
        tags: createPostDto.tags || [],
        userId: user.userId ?? user.id,
        visibility: createPostDto.visibility,
      });

      return serializeSingle(request, this.serializer, data);
    } catch (error: unknown) {
      if (error instanceof Error && 'response' in error) {
        return returnBadRequest(
          this.getBadRequestResponse((error as { response: unknown }).response),
        );
      }
      throw error;
    }
  }

  /**
   * Create a remix version of an existing post for A/B testing
   * Copies all properties from original post but with new description
   * Links to original post for KPI comparison
   */
  @Post(':postId/remixes')
  @RequiredScopes(...API_KEY_POST_DRAFTING_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async createRemixPost(
    @Req() request: Request,
    @Param('postId') postId: string,
    @Body() dto: CreateRemixPostDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    try {
      // Verify the original post exists and user has access
      const originalPost = await this.postsService.findOne({ id: postId }, [
        PopulatePatterns.ingredientsMinimal,
        PopulatePatterns.credentialMinimal,
      ]);

      if (!originalPost) {
        throw new HttpException(
          {
            detail: 'Original post not found',
            title: `Post ${postId} not found`,
          },
          HttpStatus.NOT_FOUND,
        );
      }

      if (originalPost.organizationId !== user.organizationId) {
        throw new HttpException(
          {
            detail: 'You do not have access to this post',
            title: 'Access denied',
          },
          HttpStatus.FORBIDDEN,
        );
      }

      const remixPost = await this.postsService.createRemix(
        postId,
        dto.description,
        {
          brandId: user.brandId,
          label: dto.label,
          organizationId: user.organizationId,
          userId: user.userId ?? user.id,
        },
      );

      // Create activity log
      await this.activityRecorder.record({
        brandId: user.brandId,
        entityId: remixPost.id,
        entityModel: ActivityEntityModel.POST,
        key: ActivityKey.POST_CREATED,
        organizationId: user.organizationId,
        source: ActivitySource.WEB,
        userId: user.userId ?? user.id,
        value: (remixPost.id as string).toString(),
      });

      return serializeSingle(request, this.serializer, remixPost);
    } catch (error: unknown) {
      if (error instanceof Error && 'response' in error) {
        return returnBadRequest(
          this.getBadRequestResponse((error as { response: unknown }).response),
        );
      }
      throw error;
    }
  }
}
