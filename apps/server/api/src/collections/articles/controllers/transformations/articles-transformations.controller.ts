/**
 * Articles Transformations Controller
 * Handles routes that derive new content or analysis from an existing article:
 * - Convert to a social thread
 * - Analyze virality
 * - Score SEO
 * - Create a remix
 * - Generate a media prompt
 * - Generate image / video configuration
 */

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  GenerateArticleImageDto,
  GenerateArticleVideoDto,
} from '@api/collections/articles/dto/article-transformation-bodies.dto';
import { CreateRemixArticleDto } from '@api/collections/articles/dto/create-remix-article.dto';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { DEFAULT_MINI_TEXT_MODEL } from '@api/constants/default-mini-text-model.constant';
import { Credits } from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import type { CreditsGuardRequest } from '@api/helpers/guards/credits/credits.guard';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { resolveGenerationDefaultModel } from '@api/helpers/utils/generation-defaults/generation-defaults.util';
import {
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import { RouterService } from '@api/services/router/router.service';
import { ScoreSeoDto } from '@api/services/seo/dto/score-seo.dto';
import { SeoScorerService } from '@api/services/seo/seo-scorer.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import {
  ActivitySource,
  ApiKeyScope,
  ByokProvider,
  ModelCategory,
} from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { ArticleSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * Entity name used in 404 payloads. Mirrors the `entityName` these routes
 * inherited from `BaseCRUDController` before the split.
 */
const ARTICLE_ENTITY_NAME = 'Article';

/**
 * Not-found `type` used by `returnNotFound`. Kept as the literal
 * `ArticlesController` — before the split this resolved from
 * `BaseCRUDController.constructorName` — so error payloads stay byte-identical.
 */
const ARTICLE_NOT_FOUND_TYPE = 'ArticlesController';

@AutoSwagger()
@Controller('articles')
@UseInterceptors(CreditsInterceptor)
@UseGuards(RolesGuard)
@OrganizationModule('playground')
export class ArticlesTransformationsController {
  private readonly serializer = ArticleSerializer;

  constructor(
    private readonly articlesService: ArticlesService,
    private readonly brandsService: BrandsService,
    private readonly loggerService: LoggerService,
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly routerService: RouterService,
    private readonly seoScorerService: SeoScorerService,
    private readonly textGenerationCreditsService: TextGenerationCreditsService,
  ) {}

  @Post(':articleId/thread-conversions')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async convertToThread(
    @Param('articleId') articleId: string,
    @CurrentUser() user: User,
  ) {
    return await this.articlesService.convertToTwitterThread(
      articleId,
      user.userId ?? user.id,
      user.organizationId,
      user.brandId,
    );
  }

  @Post(':articleId/virality-analyses')
  @UseGuards(CreditsGuard)
  @Credits({
    allowByokBypass: true,
    description: 'Article virality analysis (text model)',
    modelKey: DEFAULT_MINI_TEXT_MODEL,
    provider: ByokProvider.OPENROUTER,
    source: ActivitySource.ARTICLE_VIRALITY_ANALYSIS,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async analyzeVirality(
    @Param('articleId') articleId: string,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    return await this.articlesService.analyzeVirality(
      articleId,
      user.userId ?? user.id,
      user.organizationId,
      user.brandId,
      (request as CreditsGuardRequest).creditsConfig?.byokApiKeyOverride,
    );
  }

  @Post(':articleId/seo-scores')
  @UseGuards(CreditsGuard)
  @Credits({
    description: 'SEO scoring (text model)',
    modelKey: DEFAULT_MINI_TEXT_MODEL,
    source: ActivitySource.ARTICLE_ENHANCEMENT,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async scoreSeo(
    @Req() request: Request,
    @Param('articleId') articleId: string,
    @Body() dto: ScoreSeoDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    // The scorer reads the article under `user.organizationId`, so the lookup
    // is scoped to the same organization: a foreign article is a 404 here
    // instead of being hydrated and rejected after the query.
    const where = {
      id: articleId,
      isDeleted: false,
      organizationId: user.organizationId,
    };
    const results = await this.articlesService.findAll(
      { where },
      { pagination: false },
    );

    if (!results?.docs || results.docs.length === 0) {
      ErrorResponse.notFound(ARTICLE_ENTITY_NAME, articleId);
    }

    const article = results.docs[0];

    await this.seoScorerService.scoreArticle(
      articleId,
      user.organizationId,
      dto.targetKeyword,
    );

    const updatedResults = await this.articlesService.findAll(
      { where },
      { pagination: false },
    );

    return serializeSingle(
      request,
      this.serializer,
      updatedResults?.docs?.[0] ?? article,
    );
  }

  /**
   * Create a remix version of an existing article
   * Copies all content from original article with optional new title
   */
  @Post(':articleId/remixes')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async createRemix(
    @Req() request: Request,
    @Param('articleId') articleId: string,
    @Body() dto: CreateRemixArticleDto,
    @CurrentUser() user: User,
  ) {
    try {
      const remixArticle = await this.articlesService.createRemix(
        articleId,
        user.userId ?? user.id,
        user.organizationId,
        user.brandId,
        {
          ...(dto.label && { label: `Remix: ${dto.label}` }),
        },
      );

      return serializeSingle(request, this.serializer, remixArticle);
    } catch (error: unknown) {
      this.loggerService.error('Failed to create remix article', {
        articleId,
        dto,
        error,
        user,
      });

      throw error;
    }
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':articleId/prompts')
  @UseGuards(CreditsGuard)
  @Credits({
    // DEFAULT_MINI_TEXT_MODEL completes through OpenRouter; the guard-resolved
    // key reaches dispatch via the workflow's non-persisted runtimeContext.
    allowByokBypass: true,
    description: 'Media prompt generation (text model)',
    modelKey: DEFAULT_MINI_TEXT_MODEL,
    provider: ByokProvider.OPENROUTER,
    source: ActivitySource.ARTICLE_PROMPT_GENERATION,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async generatePrompt(
    @Req() request: Request,
    @Param('articleId') articleId: string,
    @CurrentUser() user: User,
  ) {
    const prompt = await this.articlesService.generateHeaderPrompt(
      articleId,
      user.userId ?? user.id,
      user.organizationId,
      this.textGenerationCreditsService.guardResolvedDispatch(request),
    );

    return { prompt };
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':articleId/images')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async generateImageFromArticle(
    @Param('articleId') articleId: string,
    @Body() body: GenerateArticleImageDto,
    @CurrentUser() user: User,
  ) {
    const article = await this.articlesService.findOne({
      id: articleId,
      OR: [
        { userId: user.userId ?? user.id },
        { organizationId: user.organizationId },
      ],
    });

    if (!article) {
      return returnNotFound(ARTICLE_NOT_FOUND_TYPE, articleId);
    }

    // Get brand for default model
    const brand = article.brandId
      ? await this.brandsService.findOne({
          id: article.brandId,
          organizationId: user.organizationId,
        })
      : null;

    const organizationSettings =
      await this.organizationSettingsService.findOneSelect(
        { organizationId: user.organizationId },
        { defaultImageModel: true },
      );
    const model = resolveGenerationDefaultModel<string>({
      brandDefault: brand?.defaultImageModel,
      explicit: body.model,
      organizationDefault: organizationSettings?.defaultImageModel,
      systemDefault: await this.routerService.getDefaultModel(
        ModelCategory.IMAGE,
      ),
    });

    // Return prompt and configuration for frontend to use
    return {
      config: {
        height: body.height || 1024,
        model,
        width: body.width || 1024,
      },
      prompt: article.generationPrompt || article.summary,
    };
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':articleId/videos')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async generateVideoFromArticle(
    @Param('articleId') articleId: string,
    @Body() body: GenerateArticleVideoDto,
    @CurrentUser() user: User,
  ) {
    const article = await this.articlesService.findOne({
      id: articleId,
      OR: [
        { userId: user.userId ?? user.id },
        { organizationId: user.organizationId },
      ],
    });

    if (!article) {
      return returnNotFound(ARTICLE_NOT_FOUND_TYPE, articleId);
    }

    // Get brand for default model
    const brand = article.brandId
      ? await this.brandsService.findOne({
          id: article.brandId,
          organizationId: user.organizationId,
        })
      : null;

    const organizationSettings =
      await this.organizationSettingsService.findOneSelect(
        { organizationId: user.organizationId },
        { defaultVideoModel: true },
      );
    const model = resolveGenerationDefaultModel<string>({
      brandDefault: brand?.defaultVideoModel,
      explicit: body.model,
      organizationDefault: organizationSettings?.defaultVideoModel,
      systemDefault: await this.routerService.getDefaultModel(
        ModelCategory.VIDEO,
      ),
    });

    // Return prompt and configuration for frontend to use
    return {
      config: {
        duration: body.duration || 8,
        model,
      },
      prompt: article.generationPrompt || article.summary,
    };
  }
}
