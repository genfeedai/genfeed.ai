import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AgentStrategiesQueryDto } from '@api/collections/agent-strategies/dto/agent-strategies-query.dto';
import { CreateAgentStrategyDto } from '@api/collections/agent-strategies/dto/create-agent-strategy.dto';
import { RunAgentStrategyWorkflowDto } from '@api/collections/agent-strategies/dto/run-agent-strategy-workflow.dto';
import { UpdateAgentStrategyDto } from '@api/collections/agent-strategies/dto/update-agent-strategy.dto';
import type { AgentStrategyDocument } from '@api/collections/agent-strategies/schemas/agent-strategy.schema';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentStrategyAutopilotService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot.service';
import { AgentStrategyReportsService } from '@api/collections/agent-strategies/services/agent-strategy-reports.service';
import { AgentStrategyWorkflowRunService } from '@api/collections/agent-strategies/services/agent-strategy-workflow-run.service';
import { toWorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { InheritedRouteAccess } from '@api/helpers/decorators/scopes/inherited-route-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { parseOptionalBoolean } from '@api/helpers/dto/optional-boolean.transform';
import { PageQueryDto } from '@api/helpers/dto/page-query.dto';
import { PaginationQueryDto } from '@api/helpers/dto/pagination-query.dto';
import { RunCreditsInterceptor } from '@api/helpers/interceptors/run-credits/run-credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { transformPaginationFormat } from '@api/shared/utils/pagination-transform/pagination-transform.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import {
  AgentStrategyOpportunitySerializer,
  AgentStrategySerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Agent Strategies')
@AutoSwagger()
@OrganizationModule('automation')
@UseInterceptors(RunCreditsInterceptor)
@Controller('agent-strategies')
@InheritedRouteAccess({
  create: RequiredScopes(ApiKeyScope.ADMIN),
  findOne: ApiKeyReadAccess(),
  remove: RequiredScopes(ApiKeyScope.ADMIN),
})
export class AgentStrategiesController extends BaseCRUDController<
  AgentStrategyDocument,
  CreateAgentStrategyDto,
  UpdateAgentStrategyDto,
  AgentStrategiesQueryDto
> {
  constructor(
    public readonly agentStrategiesService: AgentStrategiesService,
    private readonly agentStrategyAutopilotService: AgentStrategyAutopilotService,
    private readonly agentStrategyReportsService: AgentStrategyReportsService,
    private readonly agentStrategyWorkflowRunService: AgentStrategyWorkflowRunService,
    public readonly loggerService: LoggerService,
  ) {
    super(
      loggerService,
      agentStrategiesService,
      AgentStrategySerializer,
      'AgentStrategy',
      ['organization', 'brand', 'user'],
    );
  }

  public buildFindAllQuery(user: User, query: AgentStrategiesQueryDto) {
    const match: Record<string, unknown> = {
      isDeleted: query.isDeleted ?? false,
    };

    // A verified superadmin may name another organization (the admin Agents
    // page); everyone else stays on their session organization.
    const { organizationId } = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
    );
    if (!organizationId) {
      throw new UnauthorizedException('Organization not found');
    }
    match.organizationId = organizationId;

    if (query.platform) {
      match.platforms = query.platform;
    }

    const isActive = parseOptionalBoolean(query.isActive);
    if (isActive !== undefined) {
      match.isActive = isActive;
    }

    const isEnabled = parseOptionalBoolean(query.isEnabled);
    if (isEnabled !== undefined) {
      match.isEnabled = isEnabled;
    }

    if (query.agentType) {
      match.agentType = query.agentType;
    }

    if (query.brandId) {
      match.brandId = query.brandId;
    }

    return {
      orderBy: handleQuerySort(query.sort),
      where: match,
    };
  }

  /**
   * The saver's authenticated principal becomes the strategy's schedule actor
   * (while it is active and enabled). Any actor or principal the client sent is
   * discarded first: the only source is the guard-authenticated user or API key.
   */
  public override enrichCreateDto(
    createDto: Partial<CreateAgentStrategyDto>,
    user: User,
  ): CreateAgentStrategyDto {
    return this.withSchedulePrincipal(
      super.enrichCreateDto(createDto, user),
      user,
    );
  }

  public override async enrichUpdateDto(
    updateDto: Partial<UpdateAgentStrategyDto>,
    user: User,
  ): Promise<UpdateAgentStrategyDto> {
    return this.withSchedulePrincipal(
      await super.enrichUpdateDto(updateDto, user),
      user,
    );
  }

  private withSchedulePrincipal<T extends object>(dto: T, user: User): T {
    const {
      schedulePrincipal: _clientPrincipal,
      scheduleInitiatingActor: _clientActor,
      ...rest
    } = dto as Record<string, unknown>;
    return {
      ...rest,
      schedulePrincipal: toWorkflowSchedulePrincipal(user),
    } as T;
  }

  public canUserModifyEntity(
    user: User,
    entity: AgentStrategyDocument,
  ): boolean {
    const entityOrganizationId = entity.organizationId;

    if (
      entityOrganizationId &&
      user.organizationId &&
      entityOrganizationId === user.organizationId
    ) {
      return true;
    }

    return Boolean(user?.isSuperAdmin);
  }

  /**
   * Bind the concrete query DTO so ValidationPipe transforms `?isActive=true`.
   * The generic `@Query() query: QueryDto` on BaseCRUDController erases the
   * metatype, so query-string booleans would otherwise reach Prisma as strings.
   */
  @Get()
  @ApiKeyReadAccess()
  override async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: AgentStrategiesQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    return super.findAll(request, user, query);
  }

  /**
   * Update a strategy. Overrides the base handler so a change to `isActive`
   * runs through the service's scheduler resets (next-run queueing, failure
   * clearing) — rather than a plain field write. Any remaining fields fall
   * through to the default CRUD patch.
   */
  @Patch(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  override async patch(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() updateDto: UpdateAgentStrategyDto,
  ): Promise<JsonApiSingleResponse> {
    if (typeof updateDto.isActive !== 'boolean') {
      return super.patch(request, user, id, updateDto);
    }

    const { isActive, ...rest } = updateDto;
    const strategy = await this.agentStrategiesService.setActive(
      id,
      user.organizationId,
      isActive,
      toWorkflowSchedulePrincipal(user),
    );

    if (!strategy) {
      throw new NotFoundException('Strategy');
    }

    // Apply any remaining fields via the default patch path.
    if (Object.keys(rest).length > 0) {
      return super.patch(request, user, id, rest as UpdateAgentStrategyDto);
    }

    return serializeSingle(request, AgentStrategySerializer, strategy);
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':id/run-now')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Manually trigger a proactive run' })
  @ApiResponse({ description: 'Run triggered', status: 200 })
  async runNow(
    @Param('id') id: string,
    @CurrentUser() user: User,
  ): Promise<{ message: string }> {
    const strategy = await this.agentStrategiesService.findOneById(
      id,
      user.organizationId,
    );

    if (!strategy) {
      throw new NotFoundException('Strategy');
    }

    await this.agentStrategiesService.patch(id, {
      nextRunAt: new Date(),
    } as UpdateAgentStrategyDto);

    return {
      message: 'Agent run queued. It will execute on the next minute cycle.',
    };
  }

  @TenantReadPolicy('selected')
  @Get(':id/workflow-binding')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary:
      'Preview the deterministic workflow bound to this agent and filled input slots',
  })
  async workflowBinding(@Param('id') id: string, @CurrentUser() user: User) {
    return this.agentStrategyWorkflowRunService.preview(
      id,
      resolveTenantReadScope(user).organizationId,
    );
  }

  @Post(':id/run-workflow')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Fill workflow inputs from the agent (topic/prompt/assets) and run the bound deterministic workflow',
  })
  @ApiResponse({ description: 'Workflow execution started', status: 200 })
  async runWorkflow(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: RunAgentStrategyWorkflowDto,
  ) {
    return this.agentStrategyWorkflowRunService.run(
      id,
      user.organizationId,
      user.id,
      body ?? {},
    );
  }

  @Post(':id/report-now')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Generate a strategy report immediately' })
  async reportNow(@Param('id') id: string, @CurrentUser() user: User) {
    return this.agentStrategyAutopilotService.generateStrategyReport(
      id,
      user.organizationId,
      'daily',
    );
  }

  @TenantReadPolicy('selected')
  @Get(':id/performance-snapshot')
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'Fetch the latest autopilot performance snapshot' })
  async performanceSnapshot(
    @Param('id') id: string,
    @CurrentUser() user: User,
  ) {
    return this.agentStrategyAutopilotService.getPerformanceSnapshot(
      id,
      resolveTenantReadScope(user).organizationId,
    );
  }

  @TenantReadPolicy('mutating')
  @Get(':id/opportunities')
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'Refresh and list strategy opportunities' })
  async listOpportunities(
    @Req() request: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Query() query: PaginationQueryDto,
  ) {
    const opportunities =
      await this.agentStrategyAutopilotService.listStrategyOpportunities(
        id,
        user.organizationId,
        query,
      );
    return serializeCollection(
      request,
      AgentStrategyOpportunitySerializer,
      opportunities,
    );
  }

  @TenantReadPolicy('selected')
  @Get(':id/reports')
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'List strategy report history' })
  async listReports(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Query() query: PageQueryDto,
  ) {
    const reports = await this.agentStrategyReportsService.listByStrategy(
      id,
      resolveTenantReadScope(user).organizationId,
      { limit: query.limit, page: query.page },
    );
    return {
      data: reports.docs,
      links: transformPaginationFormat(reports).links,
    };
  }
}
