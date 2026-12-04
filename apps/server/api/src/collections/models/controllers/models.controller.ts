import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateModelDto } from '@api/collections/models/dto/create-model.dto';
import {
  ModelsQueryDto,
  SYSTEM_USE_NONE,
} from '@api/collections/models/dto/models-query.dto';
import { UpdateModelDto } from '@api/collections/models/dto/update-model.dto';
import { type ModelDocument } from '@api/collections/models/schemas/model.schema';
import { ModelsService } from '@api/collections/models/services/models.service';
import { buildModelListOrderBy } from '@api/collections/models/utils/model-list-order.util';
import { readUnpriceableModelIds } from '@api/collections/models/utils/unpriceable-model-ids.cache';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import {
  ApiKeyScope,
  ModelLifecycle,
  type SystemModelPinStatus,
} from '@genfeedai/contracts';
import {
  getSystemModelKeysByStatus,
  SYSTEM_PINNED_MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import type {
  IModelProviderContracts,
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { ModelSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Request } from 'express';

type MatchConditions = Record<string, unknown>;

@AutoSwagger()
@Controller('models')
export class ModelsController extends BaseCRUDController<
  ModelDocument,
  CreateModelDto,
  UpdateModelDto,
  ModelsQueryDto
> {
  private organizationSettingsService!: OrganizationSettingsService;

  constructor(
    protected readonly modelsService: ModelsService,
    public readonly loggerService: LoggerService,
    private readonly moduleRef: ModuleRef,
  ) {
    super(loggerService, modelsService, ModelSerializer, 'Model');
  }

  private getOrganizationSettingsService(): OrganizationSettingsService {
    if (!this.organizationSettingsService) {
      this.organizationSettingsService = this.moduleRef.get(
        OrganizationSettingsService,
        { strict: false },
      );
    }
    return this.organizationSettingsService;
  }

  /**
   * Override enrichCreateDto to not add user field (admin-only system entities)
   */
  public enrichCreateDto(createDto: CreateModelDto): CreateModelDto {
    // Models are system entities - don't add user, brand, or organization
    return { ...createDto };
  }

  /**
   * Override enrichUpdateDto to not add user field
   */
  // @ts-expect-error - simplified override without user param
  public enrichUpdateDto(updateDto: UpdateModelDto): UpdateModelDto {
    // Models are system entities - don't add user, brand, or organization
    return { ...updateDto };
  }

  /**
   * Override canUserModifyEntity - only superadmins can modify models
   */
  public canUserModifyEntity(user: User): boolean {
    // Only superadmins can modify system models
    return getIsSuperAdmin(user);
  }

  public buildFindAllQuery(_user: User, query: ModelsQueryDto) {
    let matchConditions: MatchConditions = {
      isDeleted: query.isDeleted ?? false,
      isProviderVariant: false,
      ...(query.providers?.length && { provider: { in: query.providers } }),
    };

    // Add isActive filter if provided
    if (query.isActive !== undefined) {
      matchConditions.isActive = query.isActive;
    }

    if (query.includeRetired === false) {
      matchConditions.lifecycle = { not: ModelLifecycle.RETIRED };
    }

    if (query.registryStatus) {
      matchConditions = {
        ...matchConditions,
        ...this.buildRegistryStatusFilter(query.registryStatus),
      };
    }

    if (query.search?.trim()) {
      const search = query.search.trim();
      matchConditions.AND = [
        {
          OR: [
            { label: { contains: search, mode: 'insensitive' } },
            { key: { contains: search, mode: 'insensitive' } },
            { description: { contains: search, mode: 'insensitive' } },
          ],
        },
      ];
    }

    matchConditions = this.withLifecycleAndSystemUse(matchConditions, query);

    // A catalog group (several categories) wins over a single category.
    if (query.categories?.length) {
      matchConditions = {
        ...matchConditions,
        ...CollectionFilterUtil.buildCategoryFilter(query.categories),
      } as MatchConditions;
    } else if (query.category) {
      // Handle "other" category as a special case - match multiple categories
      if (query.category === 'other') {
        // Use CollectionFilterUtil for array matching
        const otherCategoriesFilter = CollectionFilterUtil.buildArrayFilter(
          [
            'text',
            'assistant',
            'image-edit',
            'video-edit',
            'image-upscale',
            'video-upscale',
            'voice',
          ],
          'category',
        );
        matchConditions = {
          ...matchConditions,
          ...otherCategoriesFilter,
        } as MatchConditions;
      } else {
        // Use CollectionFilterUtil for single category
        const categoryFilter = CollectionFilterUtil.buildCategoryFilter(
          query.category,
        );
        matchConditions = {
          ...matchConditions,
          ...categoryFilter,
        } as MatchConditions;
      }
    }

    // Note: Organization filtering is handled in the overridden findAll method
    // because it requires async database lookup

    return {
      orderBy: buildModelListOrderBy(query.sort),
      where: matchConditions,
    };
  }

  /**
   * Lifecycle hides models by stage, but a model the system pins to an operation
   * always stays listed. System use narrows to the models in those states.
   */
  private withLifecycleAndSystemUse(
    matchConditions: MatchConditions,
    query: ModelsQueryDto,
  ): MatchConditions {
    const clauses: unknown[] = [];

    if (query.lifecycles?.length) {
      clauses.push({
        OR: [
          { lifecycle: { in: query.lifecycles } },
          { key: { in: SYSTEM_PINNED_MODEL_KEYS } },
        ],
      });
    }

    if (query.systemUse?.length) {
      const statuses = query.systemUse.filter(
        (value): value is SystemModelPinStatus => value !== SYSTEM_USE_NONE,
      );
      const systemUse: unknown[] = [];
      if (statuses.length > 0) {
        systemUse.push({ key: { in: getSystemModelKeysByStatus(statuses) } });
      }
      if (query.systemUse.includes(SYSTEM_USE_NONE)) {
        systemUse.push({ key: { notIn: SYSTEM_PINNED_MODEL_KEYS } });
      }
      clauses.push({ OR: systemUse });
    }

    if (clauses.length === 0) return matchConditions;

    const existing = Array.isArray(matchConditions.AND)
      ? matchConditions.AND
      : [];
    return { ...matchConditions, AND: [...existing, ...clauses] };
  }

  private buildRegistryStatusFilter(
    status: NonNullable<ModelsQueryDto['registryStatus']>,
  ): MatchConditions {
    switch (status) {
      case 'approved':
        return { isActive: true, isDiscovered: true, reviewStatus: 'approved' };
      case 'discovered':
        return { isDiscovered: true };
      case 'legacy':
        return { lifecycle: ModelLifecycle.LEGACY };
      case 'pending':
        return { isActive: false, isDiscovered: true, reviewStatus: 'pending' };
      case 'rejected':
        return { reviewStatus: 'rejected' };
    }
  }

  private assertCanManageRegistry(user: User, request: Request): void {
    if (!getIsSuperAdmin(user, request)) {
      ErrorResponse.forbidden(
        'Only superadmins can manage model registry review',
      );
    }
  }

  private getReviewerId(user: User): string {
    return user.id;
  }

  private async assertCanDisableModel(modelId: string): Promise<void> {
    const model = await this.modelsService.findOne({ id: modelId });
    if (!model) {
      ErrorResponse.notFound(this.entityName, modelId);
    }

    if (!model.isDefault) {
      return;
    }

    const otherDefaults = await this.modelsService.count({
      id: { not: modelId },
      category: model.category,
      isDefault: true,
      isDeleted: false,
      organizationId: model.organizationId ?? null,
    });

    if (otherDefaults === 0) {
      ErrorResponse.validationFailed([
        {
          code: 'CANNOT_DISABLE_LAST_DEFAULT',
          field: 'isDefault',
          message:
            'Cannot disable the only default model in this category. Set another model as default first.',
        },
      ]);
    }
  }

  /**
   * Override findAll to add organization filtering support
   * When organizationId is provided, filter by its enabled model IDs.
   */
  @Get()
  async findAll(
    @Req() request: RequestWithContext,
    @CurrentUser() user: User,
    @Query() query: ModelsQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    const findAllQuery = this.buildFindAllQuery(user, query);
    const where = { ...(findAllQuery.where ?? {}) } as Record<string, unknown>;

    // Only the authenticated organization may self-heal its model allowlist.
    // Authorization and the effective read tenant were resolved above.
    const authenticatedOrgId = request.context?.organizationId
      ? request.context.organizationId
      : null;
    const isSuperAdmin = getIsSuperAdmin(user, request);
    const requestedOrgId = query.organizationId?.trim();
    const canReadRequestedOrg =
      Boolean(requestedOrgId) &&
      (isSuperAdmin || requestedOrgId === authenticatedOrgId);

    // Self-heal only the caller's current organization. A superadmin may read
    // another organization's allowlist, but a list request must not create or
    // patch that tenant's settings as a side effect.
    if (canReadRequestedOrg && requestedOrgId) {
      const organizationSettingsService = this.getOrganizationSettingsService();
      const organizationSettings =
        requestedOrgId === authenticatedOrgId
          ? await organizationSettingsService.ensureForOrganization(
              requestedOrgId,
            )
          : await organizationSettingsService.findOne({
              organizationId: requestedOrgId,
            });
      const enabledModelIds = organizationSettings?.enabledModelIds ?? [];

      if (enabledModelIds.length > 0) {
        const existingAnd = Array.isArray(where.AND) ? where.AND : [];
        where.AND = [
          ...existingAnd,
          {
            OR: [
              { id: { in: enabledModelIds } },
              { key: { in: enabledModelIds } },
            ],
          },
        ];
      } else {
        // Strict mode: no settings or an empty allowlist enables no models.
        where.id = { in: [] };
      }
    }

    // Superadmin-only rows: retired ones stop a run that picks them, and
    // unpriceable ones (red in the admin pricing panel) cannot be quoted.
    if (!isSuperAdmin) {
      const unpriceableIds = await readUnpriceableModelIds(
        this.modelsService.prisma,
        tenant.organizationId ?? undefined,
      );
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        { lifecycle: { not: ModelLifecycle.RETIRED } },
        ...(unpriceableIds.length ? [{ id: { notIn: unpriceableIds } }] : []),
      ];
    }

    if (tenant.organizationId) {
      where.OR = [
        { organizationId: null },
        { organizationId: tenant.organizationId },
      ];
    }

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const data = await this.modelsService.findAll(
      { ...findAllQuery, where },
      options,
    );
    return serializeCollection(request, ModelSerializer, data);
  }

  /**
   * Override getPopulateForOwnershipCheck - Model entities don't have user field
   */
  public getPopulateForOwnershipCheck(): [] {
    return [];
  }

  @Get(':modelId/provider-contracts')
  async getProviderContracts(
    @Req() request: RequestWithContext,
    @CurrentUser() user: User,
    @Param('modelId') modelId: string,
  ): Promise<IModelProviderContracts> {
    this.assertCanManageRegistry(user, request as unknown as Request);
    const contracts = await this.modelsService.getProviderContracts(modelId);
    if (!contracts) {
      ErrorResponse.notFound(this.entityName, modelId);
    }
    return contracts;
  }

  /**
   * Override patch to enforce mutual exclusivity of isDefault within category.
   * - Only one model per category can be isDefault: true
   * - Cannot remove the last default in a category
   */
  @Patch(':modelId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async patch(
    @Req() request: RequestWithContext,
    @CurrentUser() user: User,
    @Param('modelId') modelId: string,
    @Body() updateDto: UpdateModelDto,
  ): Promise<JsonApiSingleResponse> {
    if (updateDto.lifecycle) {
      this.assertCanManageRegistry(user, request as unknown as Request);
      if (updateDto.lifecycle !== ModelLifecycle.RECOMMENDED) {
        await this.assertCanDisableModel(modelId);
      }
      const data = await this.modelsService.transitionLifecycle(
        modelId,
        updateDto.lifecycle,
      );
      if (!data) {
        ErrorResponse.notFound(this.entityName, modelId);
      }
      return serializeSingle(
        request as unknown as Request,
        ModelSerializer,
        data,
      );
    }

    // Registry review transitions (approve/reject) route through the
    // dedicated service methods, preserving the superadmin guard and the
    // last-default protection — rather than a plain field write.
    if (updateDto.reviewStatus) {
      return this.applyRegistryReview(request, user, modelId, updateDto);
    }

    const model = await this.modelsService.findOne({ id: modelId });
    if (!model) {
      ErrorResponse.notFound(this.entityName, modelId);
    }

    // If turning OFF isDefault, check if it's the only default in category
    if (updateDto.isDefault === false && model.isDefault) {
      const otherDefaults = await this.modelsService.count({
        id: { not: modelId },
        category: model.category,
        isDefault: true,
        isDeleted: false,
        organizationId: model.organizationId ?? null,
      });
      if (otherDefaults === 0) {
        ErrorResponse.validationFailed([
          {
            code: 'CANNOT_REMOVE_LAST_DEFAULT',
            field: 'isDefault',
            message:
              'Cannot remove the only default model in this category. Set another model as default first.',
          },
        ]);
      }
    }

    // If setting isDefault to true, clear other defaults in same category
    if (updateDto.isDefault === true) {
      if (model.lifecycle !== ModelLifecycle.RECOMMENDED || !model.isActive) {
        ErrorResponse.validationFailed([
          {
            code: 'DEFAULT_REQUIRES_RECOMMENDED',
            field: 'isDefault',
            message: 'Only an active Recommended model can be the default.',
          },
        ]);
      }
      await this.modelsService.clearOtherDefaults(
        model.category,
        model.organizationId ?? null,
        modelId,
      );
    }

    // Call parent patch method
    return super.patch(request, user, modelId, updateDto);
  }

  /**
   * Apply a registry review transition (approve/reject) driven by the
   * `reviewStatus` field on a `PATCH /models/:id`. Superadmin-guarded; reject
   * additionally protects the last default model in a category. Approve
   * carries any remaining update fields through (e.g. `label`).
   */
  private async applyRegistryReview(
    request: RequestWithContext,
    user: User,
    modelId: string,
    updateDto: UpdateModelDto,
  ): Promise<JsonApiSingleResponse> {
    this.assertCanManageRegistry(user, request as unknown as Request);

    const { reviewStatus, reason, ...updates } = updateDto;
    const reviewedBy = this.getReviewerId(user);

    let data: ModelDocument | null;
    switch (reviewStatus) {
      case 'approved':
        data = await this.modelsService.approveRegistryModel(
          modelId,
          updates,
          reviewedBy,
        );
        break;
      case 'rejected':
        await this.assertCanDisableModel(modelId);
        data = await this.modelsService.rejectRegistryModel(modelId, {
          reason,
          reviewedBy,
        });
        break;
      default:
        data = null;
    }

    if (!data) {
      ErrorResponse.notFound(this.entityName, modelId);
    }

    return serializeSingle(
      request as unknown as Request,
      ModelSerializer,
      data,
    );
  }
}
