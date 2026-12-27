import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { assertMayPublish } from '@api/authorization/brand-access/assert-may-publish.util';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ArticlesQueryDto } from '@api/collections/articles/dto/articles-query.dto';
import { CreateArticleDto } from '@api/collections/articles/dto/create-article.dto';
import { UpdateArticleDto } from '@api/collections/articles/dto/update-article.dto';
import type { ArticleDocument } from '@api/collections/articles/schemas/article.schema';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { resolveArticleBrandContext } from '@api/collections/articles/utils/article-brand-context.util';
import { ContentEvaluationProjectionService } from '@api/collections/evaluations/services/content-evaluation-projection.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { ArticleFilterUtil } from '@api/helpers/utils/article-filter/article-filter.util';
import {
  ARTICLE_PREVIEW_TOKEN_TTL_SECONDS,
  createArticlePreviewToken,
} from '@api/helpers/utils/article-preview/article-preview-token.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { BrandCopyCheckService } from '@api/services/brand-copy-check/brand-copy-check.service';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ApiKeyScope } from '@genfeedai/contracts';
import { creatorArticlePreviewPath } from '@genfeedai/contracts/constants';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { ArticleSerializer } from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

const TRAILING_SLASH_PATTERN = /\/$/;

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('articles')
@UseInterceptors(CreditsInterceptor)
@UseGuards(RolesGuard)
export class ArticlesController extends BaseCRUDController<
  ArticleDocument,
  CreateArticleDto,
  UpdateArticleDto,
  ArticlesQueryDto
> {
  constructor(
    public readonly articlesService: ArticlesService,
    private readonly configService: ConfigService,
    public readonly loggerService: LoggerService,
    private readonly brandAccess: BrandAccessService,
    @Optional()
    private readonly evaluationProjection?: ContentEvaluationProjectionService,
    @Optional()
    private readonly brandCopyCheckService?: BrandCopyCheckService,
  ) {
    // ArticleSerializer would need to be created, using null for now
    super(loggerService, articlesService, ArticleSerializer, 'Article', [
      'user',
      'organization',
      'brand',
      'tags',
    ]);
  }

  /**
   * Override buildFindAllQuery to include organization and brand filtering
   * Uses ArticleFilterUtil for consistent filtering patterns
   */
  public buildFindAllQuery(user: User, query: ArticlesQueryDto) {
    const scope = CollectionFilterUtil.resolveAuthorizedTenantQuery(
      query,
      user,
      getIsSuperAdmin(user),
    );

    return ArticleFilterUtil.buildArticlequery(
      {
        category: query.category,
        scope: query.scope,
        search: query.search,
        sortBy: query.sortBy,
        sortOrder: query.sortOrder,
        status: query.status,
        tag: query.tag,
      },
      {
        brandId: scope.brandId ?? user.brandId,
        isDeleted: query.isDeleted ?? false,
        organizationId: scope.organizationId ?? user.organizationId,
        OR: [{ userId: user.userId ?? user.id }, { scope: 'ORGANIZATION' }],
      },
    );
  }

  // create(), findAll() and remove(:id) come from BaseCRUDController. They are
  // re-declared here only so each carries this resource's API key scope; the
  // base metadata is shared by every CRUD controller and must stay unscoped.
  @Get()
  @RequiredScopes(ApiKeyScope.ARTICLES_READ)
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: ArticlesQueryDto,
  ) {
    return super.findAll(request, user, query);
  }

  @Post()
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createDto: CreateArticleDto,
  ) {
    if (ArticleFilterUtil.isPublicArticleStatus(createDto.status)) {
      await assertMayPublish(this.brandAccess, user, request);
    }
    const brandId = await this.resolveBrand(user, createDto.brandId);
    const document = await super.create(request, user, {
      ...createDto,
      brandId,
    });
    return this.withBrandCheck(
      request,
      user,
      brandId,
      createDto.content,
      document,
    );
  }

  /**
   * An agent that wrote the article itself asks for the brand check with
   * `?brandCheck=true`; it comes back in the document's `meta`. The article
   * stays a draft either way, and publishing still refuses reader-copy leaks.
   */
  private async withBrandCheck<T extends object>(
    request: Request,
    user: User,
    brandId: string | undefined,
    content: string | undefined,
    document: T,
  ): Promise<T> {
    if (
      request.query.brandCheck !== 'true' ||
      !this.brandCopyCheckService ||
      !brandId ||
      !content
    ) {
      return document;
    }
    try {
      const brandCheck = await this.brandCopyCheckService.check({
        apiKeyId: user.apiKeyId,
        brandId,
        contentType: 'article',
        isApiKey: user.isApiKey,
        organizationId: user.organizationId,
        scopes: user.scopes,
        text: content,
        userId: user.userId ?? user.id,
      });
      const { meta } = document as { meta?: Record<string, unknown> };
      return { ...document, meta: { ...meta, brandCheck } };
    } catch {
      return document;
    }
  }

  @Delete(':id')
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    return super.remove(request, user, id);
  }

  /** Saving a published article again is an edit, not a publish. */
  private async isPublished(
    articleId: string,
    organizationId: string,
  ): Promise<boolean> {
    const article = await this.articlesService.findOne(
      scopedWhere(organizationId, { id: articleId }),
    );
    return ArticleFilterUtil.isPublicArticleStatus(article?.status);
  }

  /**
   * The brand a call acts in: the named one, else the caller's active brand. A
   * superadmin reading across organizations keeps the active brand; the brand
   * lookup is organization-scoped and would refuse another organization's.
   */
  private resolveBrand(
    user: User,
    requestedBrandId: string | undefined,
    isSuperAdmin = false,
  ) {
    return isSuperAdmin
      ? Promise.resolve(user.brandId)
      : resolveArticleBrandContext(
          this.articlesService.prisma,
          user.organizationId,
          user.brandId,
          requestedBrandId,
          user.allowedBrandIds,
        );
  }

  /**
   * A superadmin reads any organization's article; everyone else stays inside
   * the request tenant. Only the superadmin branch leaves tenant scope.
   */
  private readAsSuperAdmin<T>(
    isSuperAdmin: boolean,
    work: () => Promise<T>,
  ): Promise<T> {
    return isSuperAdmin ? crossOrgUnsafe(async () => await work()) : work();
  }

  /**
   * Override findOne to include evaluation lookup
   */
  @Get(':id')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_READ)
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') articleId: string,
    @Query('brandId') requestedBrandId?: string,
  ): Promise<JsonApiSingleResponse> {
    const isSuperAdmin = getIsSuperAdmin(user, request);
    const brandId = await this.resolveBrand(
      user,
      requestedBrandId,
      isSuperAdmin,
    );

    // Scope the database read for regular users instead of hydrating another
    // organization's article and rejecting it after the query.
    const pipeline = {
      where: {
        id: articleId,
        isDeleted: false,
        ...(!isSuperAdmin && {
          organizationId: user.organizationId.toString(),
          ...(brandId ? { brandId } : {}),
          OR: [{ userId: user.userId ?? user.id }, { scope: 'ORGANIZATION' }],
        }),
      },
    };

    // Execute aggregation using service's findAll method
    const results = await this.readAsSuperAdmin(
      isSuperAdmin,
      async () =>
        await this.articlesService.findAll(pipeline, {
          pagination: false,
        }),
    );

    if (!results?.docs || results.docs.length === 0) {
      ErrorResponse.notFound(this.entityName, articleId);
    }

    const article = results.docs[0];

    if (
      article.organizationId !== user.organizationId.toString() &&
      !isSuperAdmin
    ) {
      ErrorResponse.notFound(this.entityName, articleId);
    }

    return serializeSingle(
      request,
      this.serializer,
      (await this.evaluationProjection?.attachToItem(article, {
        brandId,
        contentType: 'article',
      })) ?? article,
    );
  }

  /**
   * Mint a shareable preview link for an unpublished article. Only articles of
   * the organization the website hosts (`PUBLIC_ARTICLES_ORGANIZATION_SLUG`)
   * have one.
   *
   * The link carries a signed, article-bound, expiring token — the only thing the
   * public articles endpoint accepts as authorisation to serve unpublished
   * content. Minting follows editor visibility; reading the resulting link is not,
   * so treat the returned URL as a bearer credential.
   */
  @Get(':articleId/preview-links')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async createPreviewLink(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('articleId') articleId: string,
    @Query('brandId') requestedBrandId?: string,
  ): Promise<{ expiresInSeconds: number; url: string }> {
    const isSuperAdmin = getIsSuperAdmin(user, request);
    const brandId = await this.resolveBrand(
      user,
      requestedBrandId,
      isSuperAdmin,
    );
    const article = await this.readAsSuperAdmin(
      isSuperAdmin,
      async () =>
        await this.articlesService.findOne(
          isSuperAdmin
            ? { id: articleId, isDeleted: false }
            : scopedWhere(user.organizationId.toString(), {
                id: articleId,
                ...(brandId ? { brandId } : {}),
                OR: [
                  { userId: user.userId ?? user.id },
                  { scope: 'ORGANIZATION' },
                ],
              }),
        ),
    );

    if (!article) {
      ErrorResponse.notFound(this.entityName, articleId);
    }

    if (
      article.organizationId !== user.organizationId.toString() &&
      !getIsSuperAdmin(user, request)
    ) {
      ErrorResponse.notFound(this.entityName, articleId);
    }

    const handle = await this.articlesService.publicArticleScope.resolveHandle(
      String(article.id),
      String(article.organizationId),
    );
    if (!handle) {
      throw new BadRequestException(
        'Only articles of a public brand are hosted on genfeed.ai, so this article has no public preview.',
      );
    }

    const publicUrl = (
      this.configService.get('GENFEEDAI_PUBLIC_URL') as string | undefined
    )?.replace(TRAILING_SLASH_PATTERN, '');

    const signingKey = this.configService.get('TOKEN_ENCRYPTION_KEY') as
      | string
      | undefined;

    const slug = article.slug ? String(article.slug) : undefined;

    const token = slug
      ? createArticlePreviewToken(slug, article.id, signingKey)
      : undefined;

    if (!slug || !publicUrl || !token) {
      throw new BadRequestException(
        'This article cannot be previewed: it needs a slug, a configured public URL, and a configured signing key.',
      );
    }

    return {
      expiresInSeconds: ARTICLE_PREVIEW_TOKEN_TTL_SECONDS,
      url: `${publicUrl}${creatorArticlePreviewPath(handle, slug)}?previewToken=${token}`,
    };
  }

  /**
   * Override patch to use ArticlesService.update() which handles publishing logic
   */
  @Patch(':articleId')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_CREATE)
  async patch(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('articleId') articleId: string,
    @Body() updateDto: UpdateArticleDto,
  ) {
    // A `restoreFromVersionId` in the patch body reverts the article to a prior
    // version (prompt snapshot). The restore path carries its own
    // ownership/version-exists guards; other update fields are ignored.
    if (
      ArticleFilterUtil.isPublicArticleStatus(updateDto.status) &&
      !(await this.isPublished(articleId, user.organizationId))
    ) {
      await assertMayPublish(this.brandAccess, user, request);
    }
    const brandId = await this.resolveBrand(user, updateDto.brandId);
    const data: ArticleDocument = updateDto.restoreFromVersionId
      ? await this.articlesService.restoreArticleVersion(
          articleId,
          updateDto.restoreFromVersionId,
          user.userId ?? user.id,
          user.organizationId,
          brandId,
        )
      : await this.articlesService.update(
          articleId,
          updateDto,
          user.userId ?? user.id,
          user.organizationId,
          brandId,
        );

    return this.withBrandCheck(
      request,
      user,
      brandId,
      updateDto.content,
      serializeSingle(request, this.serializer, data),
    );
  }

  @TenantReadPolicy('owner')
  @Get(':articleId/versions')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.ARTICLES_READ)
  async getVersions(
    @Param('articleId') articleId: string,
    @CurrentUser() user: User,
  ) {
    return await this.articlesService.getArticleVersions(
      articleId,
      user.userId ?? user.id,
      user.organizationId,
      user.brandId,
    );
  }
}
