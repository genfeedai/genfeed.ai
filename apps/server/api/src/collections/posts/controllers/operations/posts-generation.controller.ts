import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ModelsService } from '@api/collections/models/services/models.service';
import {
  createPostsGenerationHttpException,
  generationFailureMessage,
  invalidThreadCountMessage,
  isAccountThreadFormat,
  isOwnedPost,
  isTwitterPlatform,
  postAccessBlockReason,
  resolveByokApiKeyOverride,
  resolveTextDispatch,
  threadExpansionBlockReason,
} from '@api/collections/posts/controllers/operations/posts-generation.helpers';
import { EnhancePostDto } from '@api/collections/posts/dto/enhance-post.dto';
import { ExpandToThreadDto } from '@api/collections/posts/dto/expand-thread.dto';
import { GenerateAccountPostDto } from '@api/collections/posts/dto/generate-account-post.dto';
import { GenerateHooksDto } from '@api/collections/posts/dto/generate-hooks.dto';
import { GeneratePostDraftDto } from '@api/collections/posts/dto/generate-post-draft.dto';
import { GenerateSourcePostVariationsDto } from '@api/collections/posts/dto/generate-source-post-variations.dto';
import { RepurposePostDto } from '@api/collections/posts/dto/repurpose-post.dto';
import { TranslatePostDto } from '@api/collections/posts/dto/translate-post.dto';
import { PostVariationSourceGuard } from '@api/collections/posts/guards/post-variation-source.guard';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostGenerationService } from '@api/collections/posts/services/post-generation.service';
import { PostRepurposeService } from '@api/collections/posts/services/post-repurpose.service';
import { PostTranslationService } from '@api/collections/posts/services/post-translation.service';
import { PostVariationService } from '@api/collections/posts/services/post-variation.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import type { SourcePostVariationRequest } from '@api/collections/posts/services/source-post-variation.types';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { DEFAULT_MINI_TEXT_MODEL } from '@api/constants/default-mini-text-model.constant';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { TextTaskModelGuard } from '@api/helpers/guards/credits/text-task-model.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { API_KEY_POST_DRAFTING_SCOPES } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { finalizeBrandedTextCredits } from '@api/helpers/utils/credits/finalize-branded-text-credits.util';
import {
  finalizeDeferredTextCredits,
  finalizeOutputCredits,
} from '@api/helpers/utils/credits/finalize-deferred-credits.util';
import { resolveTextModelMinimumCredits } from '@api/helpers/utils/credits/organization-credits-gate.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import { ScoreSeoDto } from '@api/services/seo/dto/score-seo.dto';
import { SeoScorerService } from '@api/services/seo/seo-scorer.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import {
  ActivitySource,
  ByokProvider,
  CredentialPlatform,
  PostCategory,
  PostRepurposeMode,
  parsePlatform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { TURBO_RUN_CAPTION_BASE_CREDITS } from '@genfeedai/contracts/constants';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
  PostDraftGenerationResult,
} from '@genfeedai/contracts/interfaces';
import { PostListSerializer, PostSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@OrganizationModule('publishing')
@RequiredScopes(...API_KEY_POST_DRAFTING_SCOPES)
@Controller('posts')
@UseGuards(RolesGuard)
export class PostsGenerationController {
  private readonly serializer = PostSerializer;

  constructor(
    private readonly logger: LoggerService,
    private readonly modelsService: ModelsService,
    private readonly postGenerationService: PostGenerationService,
    private readonly postRepurposeService: PostRepurposeService,
    private readonly postTranslationService: PostTranslationService,
    private readonly postVariationService: PostVariationService,
    private readonly postsService: PostsService,
    private readonly seoScorerService: SeoScorerService,
    private readonly textGenerationCreditsService: TextGenerationCreditsService,
  ) {}

  /**
   * Generate a strict set of source-aware, brand-contextualized variations.
   * The source guard intentionally runs before CreditsGuard so missing or
   * foreign source records cannot reserve credits or reach an external model.
   */
  @Post('source-variations')
  @Credits({
    amount: TURBO_RUN_CAPTION_BASE_CREDITS,
    description: 'Source post variation',
    source: ActivitySource.POST_ENHANCEMENT,
  })
  @UseGuards(PostVariationSourceGuard, CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async generateSourceVariations(
    @Req() request: SourcePostVariationRequest,
    @CurrentUser() user: User,
    @Body() dto: GenerateSourcePostVariationsDto,
  ): Promise<JsonApiCollectionResponse> {
    const source = request.resolvedPostVariationSource;
    if (!source) {
      throw new NotFoundException('Source post');
    }

    const result = await this.postVariationService.generate({
      brandId: user.brandId,
      count: dto.count,
      organizationId: user.organizationId,
      platform: dto.platform,
      source,
      userId: user.userId ?? user.id,
    });
    finalizeOutputCredits(request, result.meta.creditCost);

    return {
      ...serializeCollection(request, PostListSerializer, {
        docs: result.posts,
      }),
      meta: { ...result.meta },
    };
  }

  /**
   * Repurpose an existing post into a draft for another channel (#2588).
   *
   * Deterministic mode adapts the caption through the channel capability
   * catalog with no LLM involved; agent mode rewrites it with the content
   * engine and lands the draft in the review queue. Credits are deferred and
   * only finalized for agent mode, so deterministic repurposing stays free.
   */
  @Post(':postId/repurpose')
  @Credits({
    description: 'Post repurpose (agent rewrite)',
    source: ActivitySource.POST_ENHANCEMENT,
  })
  @DeferCreditsUntilModelResolution()
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async repurposePost(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('postId') postId: string,
    @Body() dto: RepurposePostDto,
  ): Promise<JsonApiSingleResponse> {
    const result = await this.postRepurposeService.repurpose({
      credentialId: dto.credentialId,
      mode: dto.mode,
      organizationId: user.organizationId,
      platform: dto.platform,
      postId,
      userId: user.userId ?? user.id,
    });

    if (dto.mode === PostRepurposeMode.AGENT) {
      finalizeDeferredTextCredits(request, TURBO_RUN_CAPTION_BASE_CREDITS);
    }

    return serializeSingle(request, this.serializer, {
      ...result.draft,
      repurposeAdjustments: result.adjustments,
    });
  }

  /**
   * Translate a post, or the whole thread it belongs to, into other languages.
   * Each language becomes its own linked draft. The service checks the balance
   * once it knows the length; only saved languages are charged.
   */
  @Post(':postId/translations')
  @Credits({
    description: 'Post translation',
    source: ActivitySource.POST_ENHANCEMENT,
  })
  @DeferCreditsUntilModelResolution()
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async translatePost(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('postId') postId: string,
    @Body() dto: TranslatePostDto,
  ): Promise<JsonApiCollectionResponse> {
    const { creditCost, drafts, failedLanguages } =
      await this.postTranslationService.translate({
        languages: dto.languages,
        organizationId: user.organizationId,
        postId,
        userId: user.userId ?? user.id,
      });
    finalizeDeferredTextCredits(request, creditCost);

    return {
      ...serializeCollection(request, PostListSerializer, { docs: drafts }),
      meta: { creditCost, failedLanguages },
    };
  }

  @Post('draft-generations')
  @Credits({
    description: 'Generate post draft (text model)',
    source: ActivitySource.POST_GENERATION,
  })
  @DeferCreditsUntilModelResolution()
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  async generateDraftText(
    @Req() request: Request,
    @Body() dto: GeneratePostDraftDto,
    @CurrentUser() user: User,
  ): Promise<PostDraftGenerationResult> {
    return finalizeBrandedTextCredits(
      request,
      (model) => resolveTextModelMinimumCredits(this.modelsService, model),
      (onProviderDispatch) =>
        this.postGenerationService.generateDraftText(
          dto,
          user,
          this.textGenerationCreditsService.deferredKeyResolver(
            request,
            user.organizationId,
          ),
          { onProviderDispatch },
        ),
    );
  }

  @Post('account-generations')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async generateAccountContent(
    @Req() request: Request,
    @Body() dto: GenerateAccountPostDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiCollectionResponse> {
    if (isAccountThreadFormat(dto.format)) {
      const invalidCount = invalidThreadCountMessage(dto.count);
      if (invalidCount) {
        throw createPostsGenerationHttpException(
          invalidCount.detail,
          invalidCount.title,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    try {
      const createdPosts =
        await this.postGenerationService.startAccountContentGeneration(
          dto,
          user,
        );

      return serializeCollection(request, PostListSerializer, {
        docs: createdPosts,
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to generate account content', error);
      throw createPostsGenerationHttpException(
        generationFailureMessage(
          error,
          'An error occurred while generating account content',
        ),
        'Failed to generate account content',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Expand a post into an X thread: it stays first and AI writes the rest
   */
  @Post(':postId/thread-expansions')
  @Credits({
    allowByokBypass: true,
    description: 'Thread expansion (text model)',
    provider: ByokProvider.OPENROUTER,
    source: ActivitySource.POST_ENHANCEMENT,
    textTask: 'copywriting',
  })
  @UseGuards(TextTaskModelGuard, CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async expandToThread(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('postId') postId: string,
    @Body() dto: ExpandToThreadDto,
  ): Promise<JsonApiCollectionResponse> {
    const originalPost = await this.postsService.findOne({ id: postId }, [
      PopulatePatterns.ingredientsMinimal,
      PopulatePatterns.credentialMinimal,
    ]);
    const existingChildren = originalPost
      ? await this.postsService.count(originalPost.organizationId, {
          parentId: postId,
        })
      : 0;
    const blockReason = threadExpansionBlockReason({
      existingChildren,
      isOwned: isOwnedPost(originalPost, user.organizationId),
      isTwitter: isTwitterPlatform(originalPost?.platform),
      postExists: Boolean(originalPost),
    });

    if (blockReason || !originalPost) {
      throw createPostsGenerationHttpException(
        blockReason?.detail ?? 'The specified post does not exist',
        blockReason?.title ?? 'Post not found',
        blockReason?.status ?? HttpStatus.NOT_FOUND,
      );
    }

    const createdPosts: PostDocument[] = [originalPost];
    const additionalCount = dto.count - 1;

    for (let i = 0; i < additionalCount; i++) {
      const childPost = await this.postsService.create({
        brandId: user.brandId,
        category: PostCategory.TEXT,
        credentialId: originalPost.credentialId ?? undefined,
        description: 'Generating...',
        ingredients: [],
        label: '',
        order: i + 1,
        organizationId: user.organizationId,
        parentId: postId,
        platform:
          parsePlatform(originalPost.platform) ?? CredentialPlatform.TWITTER,
        targetExecutionState: TargetExecutionState.PUBLISHING,
        userId: user.userId ?? user.id,
      });
      createdPosts.push(childPost);
    }

    const response = serializeCollection(request, PostListSerializer, {
      docs: createdPosts,
    });

    this.postGenerationService
      .expandThreadAsync(
        originalPost,
        createdPosts.slice(1),
        dto,
        user,
        resolveTextDispatch(request),
      )
      .catch((error) => {
        this.logger.error('Failed to expand thread asynchronously', error);
      });

    return response;
  }

  /**
   * Takes a user prompt and uses AI to modify the post description accordingly
   */
  @Post(':postId/enhancements')
  @Credits({
    allowByokBypass: true,
    description: 'Post content enhancement (text model)',
    provider: ByokProvider.OPENROUTER,
    source: ActivitySource.POST_ENHANCEMENT,
    textTask: 'rewriting',
  })
  @UseGuards(TextTaskModelGuard, CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async enhancePost(
    @Req() request: Request,
    @Param('postId') postId: string,
    @Body() dto: EnhancePostDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const post = await this.postsService.findOne({ id: postId }, [
      PopulatePatterns.ingredientsMinimal,
      PopulatePatterns.credentialMinimal,
    ]);

    const enhanceAccess = postAccessBlockReason(
      post,
      user.organizationId,
      postId,
    );
    if (enhanceAccess) {
      throw createPostsGenerationHttpException(
        enhanceAccess.detail,
        enhanceAccess.title,
        enhanceAccess.status,
      );
    }
    if (!post) {
      throw new NotFoundException('Post', postId);
    }

    try {
      const resultPost = await this.postGenerationService.enhancePost(
        post,
        dto,
        user,
        resolveTextDispatch(request),
      );

      return serializeSingle(request, this.serializer, resultPost);
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      const errorMessage = generationFailureMessage(error, 'Unknown error');
      const errorStack = error instanceof Error ? error.stack : undefined;

      this.logger.error(`Post enhancement failed: ${errorMessage}`, errorStack);
      throw createPostsGenerationHttpException(
        errorMessage || 'Failed to enhance post content',
        'Enhancement failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
        error,
      );
    }
  }

  @Post(':postId/seo-scores')
  @Credits({
    description: 'SEO scoring (text model)',
    modelKey: DEFAULT_MINI_TEXT_MODEL,
    source: ActivitySource.POST_ENHANCEMENT,
  })
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async scoreSeo(
    @Req() request: Request,
    @Param('postId') postId: string,
    @Body() dto: ScoreSeoDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const post = await this.postsService.findOne({ id: postId }, [
      PopulatePatterns.ingredientsMinimal,
      PopulatePatterns.credentialMinimal,
    ]);

    const seoAccess = postAccessBlockReason(post, user.organizationId, postId);
    if (seoAccess) {
      throw createPostsGenerationHttpException(
        seoAccess.detail,
        seoAccess.title,
        seoAccess.status,
      );
    }

    await this.seoScorerService.scorePost(
      postId,
      user.organizationId,
      dto.targetKeyword,
    );

    const updatedPost = await this.postsService.findOne({ id: postId }, [
      PopulatePatterns.ingredientsMinimal,
      PopulatePatterns.credentialMinimal,
      PopulatePatterns.userMinimal,
      PopulatePatterns.brandMinimal,
    ]);

    return serializeSingle(request, this.serializer, updatedPost ?? post);
  }

  @Post('hook-generations')
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  // @ts-expect-error TS2345
  @Credits({
    allowByokBypass: true,
    amount: 1,
    provider: ByokProvider.OPENROUTER,
    source: ActivitySource.IMAGE_GENERATION,
  })
  @LogMethod({ logEnd: true, logError: true, logStart: true })
  async generateHookVariations(
    @CurrentUser() user: User,
    @Body() dto: GenerateHooksDto,
    @Req() request: Request,
  ) {
    try {
      return await this.postGenerationService.generateHookVariations(
        dto,
        user,
        resolveByokApiKeyOverride(request),
      );
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      const errorMessage = generationFailureMessage(error, 'Unknown error');
      this.logger.error(`Hook generation failed: ${errorMessage}`);
      throw createPostsGenerationHttpException(
        errorMessage || 'Failed to generate hook variations',
        'Hook generation failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
