import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ContentPlanItemsService } from '@api/collections/content-plan-items/services/content-plan-items.service';
import { GenerateContentPlanDto } from '@api/collections/content-plans/dto/generate-content-plan.dto';
import { UpdateContentPlanDto } from '@api/collections/content-plans/dto/update-content-plan.dto';
import { ContentPlansService } from '@api/collections/content-plans/services/content-plans.service';
import { AUTOMATION_WORKFLOW_IDS } from '@api/collections/workflows/services/automation-workflow-definitions';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  PaginationQueryDto,
  resolvePageWindow,
} from '@api/helpers/dto/pagination-query.dto';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ContentPlanSeedsService } from '@api/services/content-engine/content-plan-seeds.service';
import { ContentPlannerService } from '@api/services/content-engine/content-planner.service';
import { GenerateStudioProposalsDto } from '@api/services/content-engine/dto/generate-studio-proposals.dto';
import { StudioProposalsService } from '@api/services/content-engine/studio-proposals.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import {
  ContentPlanItemSerializer,
  ContentPlanSerializer,
} from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('ContentEngine')
@Controller('brands/:brandId/content')
export class ContentEngineController {
  constructor(
    private readonly contentPlannerService: ContentPlannerService,
    private readonly contentPlansService: ContentPlansService,
    private readonly contentPlanItemsService: ContentPlanItemsService,
    private readonly contentPlanSeedsService: ContentPlanSeedsService,
    private readonly studioProposalsService: StudioProposalsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  // WorkflowsModule already imports the content-engine graph, so resolve the
  // runner lazily instead of creating a module cycle here.
  private get systemWorkflowRunner(): SystemWorkflowRunnerService {
    return this.moduleRef.get(SystemWorkflowRunnerService, { strict: false });
  }

  // Studio proposals

  /** Agent-written drafts Playground and Storyboard open on (#7341). */
  @RateLimit(RateLimitPresets.generationStart)
  @Post('studio-proposals')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async generateStudioProposals(
    @CurrentUser() user: User,
    @Param('brandId') brandId: string,
    @Body() dto: GenerateStudioProposalsDto,
  ) {
    return this.studioProposalsService.propose({
      brandId,
      count: dto.count,
      organizationId: user.organizationId,
      surface: dto.surface,
      userId: user.userId ?? user.id,
    });
  }

  // Plans

  @RateLimit(RateLimitPresets.generationStart)
  @Post('plans')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async generatePlan(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('brandId') brandId: string,
    @Body() dto: GenerateContentPlanDto,
  ) {
    const organization = user.organizationId;
    const userId = user.userId ?? user.id;
    const { items, plan } = await this.contentPlannerService.generatePlan(
      organization,
      brandId,
      userId,
      dto,
    );
    return {
      items: serializeCollection(req, ContentPlanItemSerializer, {
        docs: items,
      }),
      plan: serializeSingle(req, ContentPlanSerializer, plan),
    };
  }

  /**
   * Preview surface for cold-start seeding: what a plan would be grounded in
   * before the caller picks a subset via `GenerateContentPlanDto.seeds`.
   * Declared before `plans/:planId` so `seeds` never matches that param.
   */
  @TenantReadPolicy('selected')
  @Get('plans/seeds')
  @ApiKeyReadAccess()
  async getPlanSeeds(
    @CurrentUser() user: User,
    @Param('brandId') brandId: string,
  ) {
    const organization = resolveTenantReadScope(user).organizationId;
    return this.contentPlanSeedsService.buildPreview(organization, brandId);
  }

  @TenantReadPolicy('selected')
  @Get('plans')
  @ApiKeyReadAccess()
  async listPlans(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('brandId') brandId: string,
    @Query() query?: PaginationQueryDto,
  ) {
    const organization = resolveTenantReadScope(user).organizationId;
    const result = await this.contentPlansService.listByBrand(
      organization,
      brandId,
      resolvePageWindow(query),
    );
    return serializeCollection(req, ContentPlanSerializer, result);
  }

  @TenantReadPolicy('selected')
  @Get('plans/:planId')
  @ApiKeyReadAccess()
  async getPlan(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('brandId') brandId: string,
    @Param('planId') planId: string,
  ) {
    const organization = resolveTenantReadScope(user).organizationId;
    const [plan, items] = await Promise.all([
      this.contentPlansService.getByIdOrFail(organization, planId, brandId),
      this.contentPlanItemsService.listByPlan(organization, planId),
    ]);
    return {
      items: serializeCollection(req, ContentPlanItemSerializer, {
        docs: items,
      }),
      plan: serializeSingle(req, ContentPlanSerializer, plan),
    };
  }

  @Put('plans/:planId')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async updatePlan(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('brandId') brandId: string,
    @Param('planId') planId: string,
    @Body() dto: UpdateContentPlanDto,
  ) {
    const organization = user.organizationId;
    const data = await this.contentPlansService.patch(planId, {
      ...dto,
      brandId,
      organizationId: organization,
    });
    return serializeSingle(req, ContentPlanSerializer, data);
  }

  @Delete('plans/:planId')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async deletePlan(
    @CurrentUser() user: User,
    @Param('brandId') brandId: string,
    @Param('planId') planId: string,
  ) {
    const organization = user.organizationId;
    await this.contentPlansService.getByIdOrFail(organization, planId, brandId);
    await this.contentPlanItemsService.softDeleteByPlan(organization, planId);
    return this.contentPlansService.softDelete(organization, planId);
  }

  // Execution

  /**
   * Entry surface only: the plan is claimed, fanned out, and finalized by the
   * immutable `content.production.engine.plan` system workflow.
   */
  @RateLimit(RateLimitPresets.generationStart)
  @Post('plans/:planId/execute')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async executePlan(
    @CurrentUser() user: User,
    @Param('brandId') brandId: string,
    @Param('planId') planId: string,
  ) {
    const organization = user.organizationId;
    const userId = user.userId ?? user.id;
    // A workflow passes on only the text of an error, so what does not exist is
    // refused here.
    await this.contentPlansService.getByIdOrFail(organization, planId, brandId);
    const { result } = await this.systemWorkflowRunner.runWorkflow<
      Record<string, unknown>
    >({
      actionType: AUTOMATION_WORKFLOW_IDS.CONTENT_ENGINE_PLAN,
      canonicalId: AUTOMATION_WORKFLOW_IDS.CONTENT_ENGINE_PLAN,
      inputValues: { request: { brandId, planId, userId } },
      organizationId: organization,
      source: 'api:content-engine.execute-plan',
      trigger: WorkflowExecutionTrigger.API,
      userId,
    });
    return result;
  }

  /**
   * Entry surface only: one plan item runs through the immutable
   * `content.production.engine.plan-item` system workflow.
   */
  @RateLimit(RateLimitPresets.generationStart)
  @Post('plans/:planId/items/:itemId/execute')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async executeItem(
    @CurrentUser() user: User,
    @Param('brandId') brandId: string,
    @Param('planId') planId: string,
    @Param('itemId') itemId: string,
  ) {
    const organization = user.organizationId;
    const userId = user.userId ?? user.id;
    await Promise.all([
      this.contentPlansService.getByIdOrFail(organization, planId, brandId),
      this.contentPlanItemsService.getByIdOrFail(organization, itemId, planId),
    ]);
    const { result } = await this.systemWorkflowRunner.runWorkflow<
      Record<string, unknown>
    >({
      actionType: AUTOMATION_WORKFLOW_IDS.CONTENT_ENGINE_ITEM,
      canonicalId: AUTOMATION_WORKFLOW_IDS.CONTENT_ENGINE_ITEM,
      inputValues: {
        brandId,
        item: { id: itemId },
        organizationId: organization,
        planId,
        userId,
      },
      organizationId: organization,
      source: 'api:content-engine.execute-plan-item',
      trigger: WorkflowExecutionTrigger.API,
      userId,
    });
    return result;
  }
}
