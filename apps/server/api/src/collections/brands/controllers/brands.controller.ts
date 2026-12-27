import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { STRATEGY_TEMPLATES } from '@api/collections/brands/constants/strategy-templates.constant';
import {
  assertBrandHandleAvailable,
  findBrandToRelocate,
  verifyBrandAccess,
  verifyBrandSlugAccess,
} from '@api/collections/brands/controllers/brand-access.helpers';
import { toRelocationActor } from '@api/collections/brands/controllers/brand-relocation.helpers';
import { decorateBrandResponse } from '@api/collections/brands/controllers/brand-response.helpers';
import { BrandFleetAccess } from '@api/collections/brands/decorators/brand-fleet-access.decorator';
import { BrandReadScopes } from '@api/collections/brands/decorators/brand-read-scopes.decorator';
import { BrandsQueryDto } from '@api/collections/brands/dto/brands-query.dto';
import { CreateBrandDto } from '@api/collections/brands/dto/create-brand.dto';
import { UpdateBrandDto } from '@api/collections/brands/dto/update-brand.dto';
import { type BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import { BrandRelocationJobsService } from '@api/collections/brands/services/brand-relocation-jobs.service';
import { BrandSetupService } from '@api/collections/brands/services/brand-setup.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { withoutCuration } from '@api/collections/brands/utils/brand-curation-fields.util';
import { buildBrandListOrderBy } from '@api/collections/brands/utils/brand-list-order.util';
import { toBrandUpdateFields } from '@api/collections/brands/utils/brand-update-fields.util';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import { LinksService } from '@api/collections/links/services/links.service';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { MusicsService } from '@api/collections/musics/services/musics.service';
import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { UnclaimedAgentAccess } from '@api/helpers/guards/api-key/unclaimed-agent-access.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { buildSearchWhere } from '@api/helpers/utils/search-where/search-where.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import {
  resolveScopeId,
  runAsSuperAdmin,
} from '@api/shared/controllers/base-crud/base-crud-scope.util';
import { BaseService } from '@api/shared/services/base/base.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import {
  BrandRelocationSerializer,
  BrandSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Request, Response } from 'express';

@AutoSwagger()
@Controller('brands')
@BrandFleetAccess()
@BrandReadScopes()
export class BrandsController extends BaseCRUDController<
  BrandDocument,
  CreateBrandDto,
  UpdateBrandDto,
  BrandsQueryDto
> {
  constructor(
    public readonly brandsService: BrandsService,
    public readonly activityRecorder: ActivityRecorderService,
    public readonly videosService: VideosService,
    public readonly imagesService: ImagesService,
    public readonly articlesService: ArticlesService,
    public readonly musicsService: MusicsService,
    public readonly credentialsService: CredentialsService,
    public readonly linksService: LinksService,
    public readonly postsService: PostsService,
    public readonly analyticsAggregationService: AnalyticsAggregationService,
    public readonly loggerService: LoggerService,
    private readonly brandSetupService: BrandSetupService,
    private readonly relocationJobs: BrandRelocationJobsService,
    private readonly defaultModelFields: DefaultModelFieldsService,
  ) {
    super(
      loggerService,
      brandsService as unknown as BaseService<
        BrandDocument,
        CreateBrandDto,
        UpdateBrandDto
      >,
      BrandSerializer,
      'Brand',
    );
  }
  protected override removeEntity(brand: BrandDocument, id: string) {
    return this.brandsService.removeInOrganization(brand.organizationId, id);
  }

  public override enrichUpdateDto(
    updateDto: Partial<UpdateBrandDto>,
    _user: User,
  ): Promise<UpdateBrandDto> {
    return Promise.resolve(toBrandUpdateFields(updateDto));
  }

  /**
   * PATCH/DELETE: the base creator-only `userId` rule, inside the session
   * organization — a creator cannot modify their brand from another org.
   */
  public override canUserModifyEntity(
    user: User,
    entity: BrandDocument,
  ): boolean {
    const organizationId = resolveScopeId(entity.organizationId);
    return (
      Boolean(organizationId) &&
      organizationId === user.organizationId &&
      super.canUserModifyEntity(user, entity)
    );
  }

  protected override assertPatchAllowed(
    user: User,
    existing: BrandDocument,
    updateDto: Partial<UpdateBrandDto>,
    request: Request,
  ): Promise<void> {
    return runAsSuperAdmin(user, request, () =>
      this.defaultModelFields.validate({
        changes: updateDto,
        organizationId: existing.organizationId,
        stored: existing,
      }),
    );
  }

  /**
   * Update a brand. When `organizationId` differs from the brand's current org the
   * update becomes a relocation — cascading the denormalized org id across all
   * brand-owned records in one transaction (authorized as superadmin, or owner/admin
   * of both orgs). All other updates fall through to the default CRUD patch.
   */
  @AssignedBrandsOnly('content')
  @Patch(':id')
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  async patch(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() updateDto: UpdateBrandDto,
    @Res({ passthrough: true }) response?: Response,
  ): Promise<JsonApiSingleResponse> {
    // Onboarding-only flags and admin curation never reach the brand row (#1354).
    const { organizationLabel, syncOrganizationName, ...rest } =
      withoutCuration(updateDto) as UpdateBrandDto & {
        organizationLabel?: string;
        syncOrganizationName?: boolean;
      };

    const requestedOrgId = (rest as { organizationId?: string }).organizationId;
    // A relocation checks the handle itself, after authorizing both orgs.
    const handleCheck = {
      brandId: id,
      isSuperAdmin: getIsSuperAdmin(user, request),
      slug: rest.slug,
      user,
    };
    if (!requestedOrgId) {
      await assertBrandHandleAvailable(this.brandsService, handleCheck);
    }

    if (rest.agentConfig !== undefined && !syncOrganizationName) {
      throw new BadRequestException(
        'Use the brand agent-config endpoint to update agentConfig',
      );
    }

    // Brand rename that cascades to the owning organization's name/slug. The
    // cascade itself is gated server-side to the first-login window inside the
    // service, so this flag cannot rename an established organization.
    const label = (rest as { label?: string }).label;
    if (syncOrganizationName && typeof label === 'string' && label.trim()) {
      await verifyBrandAccess(this.brandsService, id, user);
      const onboardingProfileOptions = {
        ...(typeof rest.agentConfig === 'object' && rest.agentConfig !== null
          ? { agentConfig: rest.agentConfig }
          : {}),
        ...(typeof rest.description === 'string'
          ? { description: rest.description }
          : {}),
        ...(typeof organizationLabel === 'string'
          ? { organizationName: organizationLabel }
          : {}),
        ...(typeof rest.text === 'string' ? { text: rest.text } : {}),
      };
      await this.brandSetupService.updateBrandNameById(
        id,
        label,
        user,
        onboardingProfileOptions,
      );
      const renamed = await verifyBrandAccess(this.brandsService, id, user);
      return serializeSingle(
        request,
        BrandSerializer,
        renamed ? await this.decorateForResponse(renamed, user) : renamed,
      );
    }

    // No org change requested → default CRUD patch.
    if (!requestedOrgId) {
      return super.patch(request, user, id, rest as UpdateBrandDto);
    }

    const headerId = request.headers?.['idempotency-key'];
    if (headerId !== undefined) {
      if (typeof headerId !== 'string' || !isUUID(headerId))
        throw new BadRequestException('Idempotency-Key must be a UUID');
      await this.defaultModelFields.validate({ changes: rest, stored: null });
      const operation = await this.relocationJobs.enqueue(
        id,
        headerId,
        updateDto,
        toRelocationActor(user, request),
      );
      response?.status(HttpStatus.ACCEPTED);
      return serializeSingle(request, BrandRelocationSerializer, operation);
    }

    const existing = (await findBrandToRelocate(this.brandsService, id)) as
      | (BrandDocument & { organizationId?: string })
      | null;
    if (!existing) {
      throw new HttpException(
        { detail: `Brand ${id} not found`, title: 'Not Found' },
        HttpStatus.NOT_FOUND,
      );
    }

    // Same org → not a relocation; apply the remaining fields via the default patch.
    // Strip the org trigger — it is not a Brand column, so a retry that lands here
    // after the move already committed would otherwise try to persist it.
    if (existing.organizationId === requestedOrgId) {
      const { organizationId: _omitOrg, ...fields } = rest as Record<
        string,
        unknown
      >;
      await assertBrandHandleAvailable(this.brandsService, handleCheck);
      return super.patch(request, user, id, fields as UpdateBrandDto);
    }

    // A move runs as a job, so a bad default is refused before it is queued.
    await this.defaultModelFields.validate({ changes: rest, stored: null });
    const operation = await this.relocationJobs.enqueue(
      id,
      randomUUID(),
      updateDto,
      toRelocationActor(user, request),
    );
    response?.status(HttpStatus.ACCEPTED);
    return serializeSingle(request, BrandRelocationSerializer, operation);
  }

  /**
   * Preview the impact of relocating a brand to another organization: which
   * brand-owned resources move with it, and how many members lose access.
   */
  @AssignedBrandsOnly('content')
  @Get(':id/relocation-preview')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async previewRelocation(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query('organizationId') organizationId: string,
  ) {
    if (!organizationId) {
      throw new BadRequestException(
        'organizationId query parameter is required',
      );
    }

    // Counts resources across source and destination tenants; see patch().
    const actor = toRelocationActor(user, request);
    const data = await crossOrgUnsafe(
      async () =>
        await this.brandsService.previewRelocation(id, organizationId, actor),
    );

    return { data };
  }

  @WithoutBrandLimit('brand-setup')
  @Post()
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createDto: CreateBrandDto,
  ): Promise<JsonApiSingleResponse> {
    const enrichedDto = this.enrichCreateDto(withoutCuration(createDto), user);
    await this.defaultModelFields.validate({
      changes: createDto,
      organizationId: user.organizationId,
      stored: null,
    });
    const data: BrandDocument = await this.brandsService.create(enrichedDto);

    return serializeSingle(request, BrandSerializer, data);
  }

  /**
   * One organization's brands: superadmins may filter by `organizationId`, all
   * others get their session org. Creating a brand elsewhere never widens it.
   */
  public buildFindAllQuery(user: User, query: BrandsQueryDto) {
    const adminFilter = CollectionFilterUtil.buildAdminFilter(user, query);
    const isDeleted = query.isDeleted ?? false;
    const search = buildSearchWhere(query.search, {
      columns: ['label', 'slug'],
    });

    if (adminFilter) {
      // The admin filter's `brandId` is a foreign key; on Brand it is `id`.
      const { brandId: id, ...orgFilter } = adminFilter;
      return {
        orderBy: buildBrandListOrderBy(query.sort),
        where: { isDeleted, ...orgFilter, ...(id ? { id } : {}), ...search },
      };
    }

    const scope = CollectionFilterUtil.resolveAuthorizedTenantQuery(
      query,
      user,
      false,
    );
    const organizationId = scope.organizationId ?? user.organizationId;
    if (!organizationId) {
      throw new ForbiddenException('Organization not found in session');
    }

    return {
      orderBy: buildBrandListOrderBy(query.sort),
      where: { isDeleted, organizationId, ...search },
    };
  }

  @WithoutBrandLimit('shared-catalog')
  @Get('agent-config/strategy-templates')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  getStrategyTemplates() {
    return { data: STRATEGY_TEMPLATES };
  }

  @WithoutBrandLimit('brand-setup')
  @Get()
  // Members list their own org's brands too; RolesGuard checks membership.
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: BrandsQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    // buildAdminFilter only yields a filter for superadmins, who may list
    // another organization's brands (or one brand across organizations).
    if (CollectionFilterUtil.buildAdminFilter(user, query)) {
      return crossOrgUnsafe(
        async () => await super.findAll(request, user, query),
      );
    }

    const findQuery = this.buildFindAllQuery(user, query);
    const where = await this.brandsService.brandAccessService.predicate(user);
    const data = await this.brandsService.findAll(
      { ...findQuery, where: { AND: [findQuery.where, where] } },
      { customLabels, ...QueryDefaultsUtil.getPaginationDefaults(query) },
    );
    return serializeCollection(request, BrandSerializer, {
      ...data,
      docs: await this.decorateListForResponse(data.docs),
    });
  }

  /** Logos and connected accounts for list rows, batched per organization. */
  public override decorateListForResponse(
    docs: BrandDocument[],
  ): Promise<BrandDocument[]> {
    // The rows are already authorized; a superadmin list spans organizations
    // and each relation read is pinned to its brand's own organizationId.
    return crossOrgUnsafe(
      async () => await this.brandsService.attachBrandListRelations(docs),
    );
  }

  @TenantReadPolicy('selected')
  @AssignedBrandsOnly('content')
  @Get('slug')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOneBySlug(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query('slug') slug: string,
  ): Promise<JsonApiSingleResponse> {
    if (!slug) {
      throw new BadRequestException('slug query param is required');
    }

    const brand = await verifyBrandSlugAccess(
      this.brandsService,
      slug,
      user,
      resolveTenantReadScope(user),
    );

    return serializeSingle(
      request,
      BrandSerializer,
      await this.decorateForResponse(brand, user),
    );
  }

  /**
   * Resolve logo, banner and reference assets (`Asset` rows keyed by
   * `parentBrandId`), connected accounts and links; without it the setup
   * checklist reports a missing logo and the Links page lists nothing.
   */
  public override async decorateForResponse(
    brand: BrandDocument,
    _user: User,
  ): Promise<BrandDocument> {
    return decorateBrandResponse(
      brand,
      this.brandsService,
      this.credentialsService,
      this.linksService,
    );
  }

  // Not cached: links, credentials, references, logo and banner are resolved
  // from related rows, and a cached payload would go stale.
  @TenantReadPolicy('selected')
  @AssignedBrandsOnly('content')
  @Get(':brandId')
  @UnclaimedAgentAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('brandId') brandId: string,
  ): Promise<JsonApiSingleResponse> {
    await verifyBrandAccess(
      this.brandsService,
      brandId,
      user,
      resolveTenantReadScope(user),
    );

    return super.findOne(request, user, brandId);
  }

  /** Re-declared only to require `brands:write`; the base handler logs. */
  @AssignedBrandsOnly('content')
  @Delete(':id')
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  async remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    return super.remove(request, user, id);
  }
}
