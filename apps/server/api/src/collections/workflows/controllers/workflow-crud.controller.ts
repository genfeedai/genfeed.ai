import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateWorkflowDto } from '@api/collections/workflows/dto/create-workflow.dto';
import { WorkflowQueryDto } from '@api/collections/workflows/dto/query-workflow.dto';
import { UpdateWorkflowDto } from '@api/collections/workflows/dto/update-workflow.dto';
import type { WorkflowDocument } from '@api/collections/workflows/schemas/workflow.schema';
import {
  type SystemWorkflowCatalogListItem,
  SystemWorkflowCatalogService,
} from '@api/collections/workflows/services/system-workflow-catalog.service';
import { WorkflowSchedulerService } from '@api/collections/workflows/services/workflow-scheduler.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { assertCatalogWorkflowHasBrand } from '@api/collections/workflows/utils/catalog-workflow-brand.util';
import { buildWorkflowListOrderBy } from '@api/collections/workflows/utils/workflow-list-order.util';
import { buildWorkflowListWhere } from '@api/collections/workflows/utils/workflow-list-where.util';
import { withNextRunAt } from '@api/collections/workflows/utils/workflow-next-run.util';
import { toWorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { assertCanIncludeSystemWorkflows } from '@api/collections/workflows/utils/workflow-system-access.util';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { wrapError } from '@api/helpers/utils/controller/wrap-error.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { buildSearchWhere } from '@api/helpers/utils/search-where/search-where.util';
import { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { MemberRole } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { WorkflowSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

export interface SystemWorkflowCatalogResponse {
  data: SystemWorkflowCatalogListItem[];
}

export interface WorkflowStatisticsResponse {
  data: Awaited<ReturnType<WorkflowsService['getWorkflowStatistics']>>;
}

/**
 * Standard workflow CRUD (+ statistics view and ComfyUI export). Registered LAST
 * among the workflow controllers so its `:workflowId` param route never
 * shadows the literal routes (templates, batch, marketplace, …)
 * owned by the sibling controllers. Split out of the former monolithic
 * `WorkflowsController`.
 */
@AutoSwagger()
@OrganizationModule('automation')
@Controller('workflows')
@UseGuards(RolesGuard)
export class WorkflowCrudController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly workflowsService: WorkflowsService,
    private readonly workflowSchedulerService: WorkflowSchedulerService,
    private readonly systemWorkflowCatalogService: SystemWorkflowCatalogService,
    readonly _loggerService: LoggerService,
  ) {}

  @Post()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() request: Request,
    @Body() createWorkflowDto: CreateWorkflowDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    return wrapError(async () => {
      assertCatalogWorkflowHasBrand(createWorkflowDto, user.brandId);
      const workflow = await this.workflowsService.createWorkflow(
        user.userId ?? user.id,
        user.organizationId,
        createWorkflowDto,
        user.brandId || undefined,
        toWorkflowSchedulePrincipal(user),
      );

      return serializeSingle(
        request,
        WorkflowSerializer,
        withNextRunAt(workflow),
      );
    }, 'Failed to create workflow');
  }

  @Get()
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: WorkflowQueryDto,
  ): Promise<
    | JsonApiCollectionResponse
    | SystemWorkflowCatalogResponse
    | WorkflowStatisticsResponse
  > {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    assertCanIncludeSystemWorkflows(
      request,
      user,
      query.includeSystem === true,
    );

    if (query.ids !== undefined) {
      const workflows = await this.workflowsService.findVisibleByIds(
        query.ids,
        {
          brandId: tenant.brandId,
          organizationId: tenant.organizationId,
          userId: user.userId ?? user.id,
        },
      );
      return serializeCollection(request, WorkflowSerializer, {
        docs: workflows.map(withNextRunAt),
      });
    }

    // Code-owned system catalog (not persisted rows). Same collection resource
    // as workflows; filter via query instead of a parallel /system-catalog path.
    if (query.source === 'system-catalog') {
      return wrapError(async () => {
        const data =
          await this.systemWorkflowCatalogService.listCatalogForOrganization(
            tenant.organizationId,
          );
        return { data };
      }, 'Failed to list system workflow catalog');
    }

    if (query.view === 'statistics') {
      return wrapError(async () => {
        const stats = await this.workflowsService.getWorkflowStatistics(
          tenant.isOrganizationOverride ? undefined : (user.userId ?? user.id),
          tenant.organizationId,
        );
        return { data: stats };
      }, 'Failed to load workflow statistics');
    }

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);

    // `referencable=true` widens the list to every tenant workflow in the org
    // (workflow-reference pickers). `includeSystem=true` is the admin list of
    // persisted system-workflow clones. Customer Automation never sees those.
    const listWhere = buildWorkflowListWhere({
      brandId: tenant.brandId,
      includeSystem: query.includeSystem === true,
      isDeleted,
      organizationId: tenant.organizationId,
      referencable:
        tenant.isOrganizationOverride || query.referencable === true,
      userId: user.userId ?? user.id,
    });

    // The list filter may already own `AND`, so the search joins it as a
    // sibling instead of replacing it.
    const searchWhere = buildSearchWhere<Prisma.WorkflowWhereInput>(
      query.search,
      { columns: ['label', 'description'] },
    );
    const searchedWhere: Prisma.WorkflowWhereInput = searchWhere.AND
      ? { AND: [listWhere, ...searchWhere.AND] }
      : listWhere;
    // A schedule is a cron string; a removed one is stored as null.
    const where: Prisma.WorkflowWhereInput =
      query.scheduled === true
        ? {
            AND: [
              searchedWhere,
              { schedule: { not: null } },
              { schedule: { not: '' } },
            ],
          }
        : searchedWhere;

    const aggregate = {
      where,
      orderBy: buildWorkflowListOrderBy(query.sort),
    };

    const data: AggregatePaginateResult<WorkflowDocument> =
      await this.workflowsService.findAll(aggregate, options);
    return serializeCollection(request, WorkflowSerializer, {
      ...data,
      docs: data.docs.map(withNextRunAt),
    });
  }

  @TenantReadPolicy('owner')
  @Get(':workflowId/export-comfyui')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async exportComfyUI(
    @Param('workflowId') workflowId: string,
    @CurrentUser() user: User,
  ): Promise<{ data: Record<string, unknown> | null }> {
    const workflow = await this.workflowsService.findOwnedOrThrow(workflowId, {
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    const template = (workflow as WorkflowDocument).comfyuiTemplate;
    if (!template) {
      throw new HttpException(
        'This workflow does not have a ComfyUI template',
        HttpStatus.NOT_FOUND,
      );
    }

    return { data: template };
  }

  @TenantReadPolicy('selected')
  @Get(':workflowId')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() request: Request,
    @Param('workflowId') workflowId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const workflow = await this.workflowsService.findVisibleOrThrow(
      workflowId,
      {
        organizationId: resolveTenantReadScope(user).organizationId,
        userId: user.userId ?? user.id,
      },
    );

    return serializeSingle(
      request,
      WorkflowSerializer,
      withNextRunAt(workflow),
    );
  }

  /**
   * Single mutation entry point for the workflow resource. After the REST
   * audit collapse (#1354) this route absorbs the former dedicated RPC routes:
   * lifecycle publish/archive (`{ lifecycle }`), thumbnail
   * (`{ thumbnail, thumbnailNodeId }`), schedule set/remove
   * (`{ schedule, timezone, isScheduleEnabled }` — re-registers the BullMQ cron
   * via the scheduler), and marketplace publish
   * (`{ isPublic: true, isTemplate: true }` — seller-lookup/listing cascade
   * behind the service). Plain field writes fall through to `patch`.
   */
  @Patch(':workflowId')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async update(
    @Req() request: Request,
    @Param('workflowId') workflowId: string,
    @Body() updateWorkflowDto: UpdateWorkflowDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    // Marketplace publish: flip public + template and run the seller-lookup +
    // listing-creation cascade behind the service. Self-guards via
    // findMutableOwnedOrThrow inside the service.
    if (
      updateWorkflowDto.isPublic === true &&
      updateWorkflowDto.isTemplate === true
    ) {
      return wrapError(async () => {
        const authorization =
          typeof request.headers?.authorization === 'string'
            ? request.headers.authorization
            : undefined;
        const workflow = await this.workflowsService.publishToMarketplace(
          workflowId,
          user.userId ?? user.id,
          user.organizationId,
          authorization,
        );

        return serializeSingle(request, WorkflowSerializer, workflow);
      }, 'Failed to publish workflow to marketplace');
    }

    // Schedule-only patches are allowed on organization-visible system
    // workflows (pause / cadence). Graph and other field writes still require
    // a mutable owned row — canonical system graphs stay immutable.
    const touchesSchedule =
      Object.hasOwn(updateWorkflowDto, 'schedule') ||
      Object.hasOwn(updateWorkflowDto, 'timezone') ||
      Object.hasOwn(updateWorkflowDto, 'isScheduleEnabled');
    const { schedule, timezone, isScheduleEnabled, ...rest } =
      updateWorkflowDto;
    const hasNonScheduleFields = Object.keys(rest).length > 0;
    const scope = {
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    };

    const workflow =
      touchesSchedule && !hasNonScheduleFields
        ? await this.workflowsService.findVisibleOrThrow(workflowId, scope)
        : await this.workflowsService.findMutableOwnedOrThrow(
            workflowId,
            scope,
          );

    if (touchesSchedule) {
      return wrapError(async () => {
        if (hasNonScheduleFields) {
          await this.workflowsService.patch(workflowId, rest);
        }

        const nextSchedule = Object.hasOwn(updateWorkflowDto, 'schedule')
          ? (schedule ?? null)
          : (workflow.schedule ?? null);
        const nextTimezone = Object.hasOwn(updateWorkflowDto, 'timezone')
          ? (timezone ?? 'UTC')
          : (workflow.timezone ?? 'UTC');
        const nextEnabled = Object.hasOwn(
          updateWorkflowDto,
          'isScheduleEnabled',
        )
          ? (isScheduleEnabled ?? false)
          : (workflow.isScheduleEnabled ?? false);

        await this.workflowSchedulerService.updateSchedule(
          workflowId,
          user.organizationId,
          nextSchedule,
          nextTimezone,
          nextEnabled,
          toWorkflowSchedulePrincipal(user),
        );

        const updated = await this.workflowsService.findVisibleOrThrow(
          workflowId,
          scope,
        );

        return serializeSingle(
          request,
          WorkflowSerializer,
          withNextRunAt(updated),
        );
      }, 'Failed to update workflow schedule');
    }

    const data = await this.workflowsService.patch(
      workflowId,
      updateWorkflowDto,
    );

    return data
      ? serializeSingle(request, WorkflowSerializer, withNextRunAt(data))
      : returnNotFound(this.constructorName, workflowId);
  }

  @Delete(':workflowId')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async remove(
    @Req() request: Request,
    @Param('workflowId') workflowId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    await this.workflowsService.findMutableOwnedOrThrow(workflowId, {
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    const data = await this.workflowsService.remove(workflowId);
    return data
      ? serializeSingle(request, WorkflowSerializer, data)
      : returnNotFound(this.constructorName, workflowId);
  }
}
