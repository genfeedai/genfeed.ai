import { isYoutubeHiddenFrom } from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  AgentFailureQueryDto,
  AgentFailureResolutionDto,
  CreateWorkflowExecutionDto,
  UpdateWorkflowExecutionDto,
  WorkflowExecutionQueryDto,
} from '@api/collections/workflow-executions/dto/create-workflow-execution.dto';
import {
  buildCancellableExecutionWhere,
  buildReadableExecutionWhere,
} from '@api/collections/workflow-executions/services/workflow-execution-query.util';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import {
  serializeVisibleRun,
  serializeVisibleRuns,
} from '@api/collections/workflow-executions/utils/hidden-youtube-run.util';
import { AGENT_CONVERSATION_WORKFLOW_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import { BatchWorkflowResultsService } from '@api/collections/workflows/services/batch-workflow-results.service';
import { WorkflowExecutionAuthorizationService } from '@api/collections/workflows/services/workflow-execution-authorization.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import { buildSearchWhere } from '@api/helpers/utils/search-where/search-where.util';
import { handleStableAllowedQuerySort } from '@api/helpers/utils/sort/sort.util';
import type { PrismaFindAllInput } from '@api/shared/services/base/base.service';
import {
  AgentFailureReason,
  ApiKeyScope,
  MemberRole,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

/**
 * Columns the run history can be ordered by. A run's name and credits are
 * derived from its workflow and its accounting, which the list cannot order by.
 */
const WORKFLOW_EXECUTION_SORT_FIELDS: readonly string[] = [
  'completedAt',
  'createdAt',
  'durationMs',
  'startedAt',
  'status',
];

@ApiTags('Workflow Executions')
@ApiBearerAuth()
@OrganizationModule('automation')
@Controller('workflow-executions')
@UseGuards(RolesGuard)
export class WorkflowExecutionsController {
  constructor(
    private readonly workflowExecutionsService: WorkflowExecutionsService,
    private readonly workflowExecutionAuthorizationService: WorkflowExecutionAuthorizationService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get workflowExecutorService(): WorkflowExecutorService {
    const service = this.moduleRef.get(WorkflowExecutorService, {
      strict: false,
    });
    if (!service) {
      throw new Error('WorkflowExecutorService is not available');
    }
    return service;
  }

  private get batchWorkflowResultsService(): BatchWorkflowResultsService {
    const service = this.moduleRef.get(BatchWorkflowResultsService, {
      strict: false,
    });
    if (!service) {
      throw new Error('BatchWorkflowResultsService is not available');
    }
    return service;
  }

  private async buildFindAllQuery(
    organizationId: string,
    query: WorkflowExecutionQueryDto,
  ): Promise<PrismaFindAllInput> {
    // Node inputs and outputs are most of a run's size. A caller who may not
    // see YouTube data still loads them: the check for that data reads them.
    const omitsStepData = query.view === 'list' && !isYoutubeHiddenFrom();

    return {
      include: {
        ...(omitsStepData && {
          nodeResults: { omit: { input: true, output: true } },
        }),
        workflow: { select: { description: true, id: true, label: true } },
      },
      orderBy: handleStableAllowedQuerySort(
        query.sort,
        WORKFLOW_EXECUTION_SORT_FIELDS,
        { createdAt: -1 },
      ),
      where: await this.workflowExecutionsService.buildCustomerListWhere(
        organizationId,
        query,
      ),
    };
  }

  @Get()
  @ApiOperation({ summary: 'List all workflow executions' })
  @ApiQuery({
    description: 'Filter by workflow ID',
    name: 'workflowId',
    required: false,
  })
  @ApiQuery({
    description: 'Filter by status',
    name: 'status',
    required: false,
  })
  @ApiQuery({
    description:
      'Filter by agent strategy id stored in execution result metadata',
    name: 'strategyId',
    required: false,
  })
  @ApiQuery({
    description: 'Number of results',
    name: 'limit',
    required: false,
  })
  @ApiQuery({ description: 'Skip results', name: 'offset', required: false })
  @ApiResponse({ description: 'List of executions', status: 200 })
  async findAll(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query() query: WorkflowExecutionQueryDto,
    @Query('limit') limit?: string | number,
    @Query('offset') offset?: string | number,
  ) {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      req,
    );
    if (query.view === 'statistics') {
      const dayStart = new Date(query.dayStart ?? '');
      const dayEnd = new Date(query.dayEnd ?? '');
      const duration = dayEnd.getTime() - dayStart.getTime();
      if (
        !Number.isFinite(duration) ||
        duration <= 0 ||
        duration > 26 * 60 * 60 * 1000
      ) {
        throw new BadRequestException(
          'A valid dayStart and dayEnd window of at most 26 hours is required',
        );
      }
      return {
        data: await this.workflowExecutionsService.getCustomerSummary(
          tenant.organizationId,
          query,
          dayStart,
          dayEnd,
        ),
      };
    }
    const parsedLimit =
      limit !== undefined ? Number(limit) : (query.limit ?? undefined);
    const result = await this.workflowExecutionsService.findCustomerPage(
      tenant.organizationId,
      await this.buildFindAllQuery(tenant.organizationId, query),
      {
        customLabels,
        ...QueryDefaultsUtil.getPaginationDefaults({
          ...query,
          limit:
            parsedLimit !== undefined && !Number.isNaN(parsedLimit)
              ? parsedLimit
              : 20,
        }),
        offset: Number(offset) || 0,
      },
    );
    return serializeVisibleRuns(req, result);
  }

  @Get('admin/failures')
  @RolesDecorator('superadmin')
  @ApiOperation({ summary: 'List agent failures across organizations' })
  async findAdminFailures(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query() query: AgentFailureQueryDto,
  ) {
    if (!getIsSuperAdmin(user, req)) {
      throw new ForbiddenException(
        'Only platform superadmins can access agent failures',
      );
    }
    if (query.offset % query.limit !== 0) {
      throw new BadRequestException('Offset must be a multiple of limit');
    }
    // The platform failure feed spans every organization by design; the
    // superadmin gate above is the authorization, so run it as an explicit
    // cross-org read inside the request's tenant context.
    const result = await crossOrgUnsafe(
      async () =>
        await this.workflowExecutionsService.findAll(
          {
            include: {
              organization: { select: { id: true, label: true } },
              workflow: { select: { id: true, label: true } },
            },
            orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
            // tenant-scope-ignore: superadmin-only cross-tenant failure feed; both execution and workflow must be non-deleted
            where: {
              isDeleted: false,
              status: WorkflowExecutionStatus.FAILED,
              ...(query.resolution === 'open'
                ? { failureResolvedAt: null }
                : query.resolution === 'resolved'
                  ? { failureResolvedAt: { not: null } }
                  : {}),
              ...(query.failureReason
                ? query.failureReason === AgentFailureReason.UNKNOWN
                  ? {
                      OR: [
                        { failureReason: AgentFailureReason.UNKNOWN },
                        { failureReason: null },
                      ],
                    }
                  : { failureReason: query.failureReason }
                : {}),
              ...buildSearchWhere<Prisma.WorkflowExecutionWhereInput>(
                query.search,
                {
                  columns: ['id', 'error'],
                  relations: { organization: ['label'], workflow: ['label'] },
                },
              ),
              workflow: {
                is: {
                  isDeleted: false,
                  AND: [
                    {
                      metadata: {
                        path: ['sourceType'],
                        equals: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
                      },
                    },
                    { systemWorkflowVisibility: 'internal' },
                    {
                      metadata: {
                        path: ['systemWorkflow', 'duplicable'],
                        equals: false,
                      },
                    },
                    {
                      systemWorkflowCanonicalId: {
                        in: [...AGENT_CONVERSATION_WORKFLOW_IDS],
                      },
                    },
                  ],
                },
              },
            },
          },
          {
            customLabels,
            limit: query.limit,
            page: Math.floor(query.offset / query.limit) + 1,
          },
        ),
    );
    return serializeVisibleRuns(req, result);
  }

  @Patch('admin/failures/:id/resolution')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator('superadmin')
  @ApiOperation({ summary: 'Mark an agent failure as resolved or reopen it' })
  @ApiParam({ description: 'Execution ID', name: 'id' })
  async resolveAdminFailure(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: AgentFailureResolutionDto,
  ) {
    if (!getIsSuperAdmin(user, req)) {
      throw new ForbiddenException(
        'Only platform superadmins can resolve agent failures',
      );
    }
    // Same cross-org read as the failure feed; the superadmin gate above is
    // the authorization. The write below is scoped to the row's own tenant.
    const updated = await crossOrgUnsafe(async () => {
      // tenant-scope-ignore: superadmin-only lookup of a failed execution to learn its tenant
      const execution = await this.workflowExecutionsService.findOneSelect(
        { id, isDeleted: false, status: WorkflowExecutionStatus.FAILED },
        { organizationId: true },
      );
      if (!execution) {
        throw new NotFoundException('Execution');
      }
      return await this.workflowExecutionsService.patchOneWhere(
        { id, isDeleted: false, organizationId: execution.organizationId },
        dto.isResolved
          ? { failureResolvedAt: new Date(), failureResolvedBy: user.userId }
          : { failureResolvedAt: null, failureResolvedBy: null },
        ['organization', 'workflow'],
      );
    });
    if (!updated) {
      throw new NotFoundException('Execution');
    }
    return serializeVisibleRun(req, updated);
  }

  @TenantReadPolicy('selected')
  @Get('workflow/:workflowId/stats')
  @ApiOperation({ summary: 'Get execution statistics for a workflow' })
  @ApiParam({ description: 'Workflow ID', name: 'workflowId' })
  @ApiResponse({ description: 'Execution statistics', status: 200 })
  getExecutionStats(
    @CurrentUser() user: User,
    @Param('workflowId') workflowId: string,
  ) {
    return this.workflowExecutionsService.getExecutionStats(
      workflowId,
      resolveTenantReadScope(user).organizationId,
    );
  }

  @TenantReadPolicy('selected')
  @Get(':id/batch-results')
  @ApiOperation({ summary: 'Get each item of a run over a list, in order' })
  @ApiParam({ description: 'Batch execution ID', name: 'id' })
  @ApiResponse({
    description: 'Per-item status and output assets',
    status: 200,
  })
  @ApiResponse({ description: 'Not a run over a list', status: 404 })
  async getBatchResults(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    const organizationId = resolveTenantReadScope(user).organizationId;
    // Same visibility rule as reading the execution itself.
    const execution = await this.workflowExecutionsService.findOne(
      getIsSuperAdmin(user, req)
        ? { organizationId, isDeleted: false, id }
        : buildReadableExecutionWhere(
            organizationId,
            user.userId ?? user.id,
            id,
          ),
    );
    const batch = execution
      ? await this.batchWorkflowResultsService.read(organizationId, id)
      : null;
    if (!batch) {
      throw new NotFoundException('Batch execution');
    }
    return { data: batch };
  }

  @TenantReadPolicy('selected')
  @Get(':id')
  @ApiOperation({ summary: 'Get a specific execution by ID' })
  @ApiParam({ description: 'Execution ID', name: 'id' })
  @ApiResponse({ description: 'Execution details', status: 200 })
  @ApiResponse({ description: 'Execution not found', status: 404 })
  async findOne(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    const organizationId = resolveTenantReadScope(user).organizationId;
    const execution =
      await this.workflowExecutionsService.findOneWithAccounting(
        getIsSuperAdmin(user, req)
          ? { organizationId, isDeleted: false, id }
          : buildReadableExecutionWhere(
              organizationId,
              user.userId ?? user.id,
              id,
            ),
      );
    if (!execution) {
      throw new NotFoundException('Execution');
    }
    return serializeVisibleRun(req, execution);
  }

  @Post()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @ApiOperation({ summary: 'Create and start a new workflow execution' })
  @ApiResponse({ description: 'Execution created', status: 201 })
  async create(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Body() dto: CreateWorkflowExecutionDto,
  ) {
    const scope = await this.workflowExecutionAuthorizationService.authorize({
      expectedContextVersion: dto.expectedContextVersion,
      organizationId: user.organizationId,
      requestedBrandId: user.brandId || undefined,
      threadId: dto.threadId,
      userId: user.userId ?? user.id,
      workflowId: dto.workflowId,
    });
    const result = await this.workflowExecutorService.executeManualWorkflow(
      dto.workflowId,
      user.userId ?? user.id,
      user.organizationId,
      dto.inputValues ?? {},
      dto.metadata,
      dto.trigger,
      scope,
    );
    const execution = await this.workflowExecutionsService.findOne({
      id: result.executionId,
      organizationId: user.organizationId,
    });
    return serializeVisibleRun(req, execution);
  }

  @Patch(':id')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @OrganizationModule('automation', 'cancel')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @ApiOperation({ summary: 'Update an execution (cancel a running execution)' })
  @ApiParam({ description: 'Execution ID', name: 'id' })
  @ApiResponse({ description: 'Execution updated', status: 200 })
  @ApiResponse({ description: 'Execution not found', status: 404 })
  async update(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: UpdateWorkflowExecutionDto,
  ) {
    // Verify ownership first. Stop in the agent chat lands here too.
    const execution = await this.workflowExecutionsService.findOneSelect(
      buildCancellableExecutionWhere(
        user.organizationId,
        user.userId ?? user.id,
        id,
      ),
      { id: true },
    );

    if (!execution) {
      throw new NotFoundException('Execution');
    }

    // Collapsed from the former `POST /:id/cancel` RPC route (#1354). The only
    // supported transition on this surface is cancellation.
    if (dto.status !== WorkflowExecutionStatus.CANCELLED) {
      throw new BadRequestException(
        'Only cancellation (status: cancelled) is supported',
      );
    }

    const cancelled = await this.workflowExecutionsService.cancelExecution(
      id,
      user.organizationId,
    );
    return serializeVisibleRun(req, cancelled);
  }
}
