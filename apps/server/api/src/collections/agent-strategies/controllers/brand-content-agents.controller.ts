import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { UpdateDailyVideoPlanDto } from '@api/collections/agent-strategies/dto/update-daily-video-plan.dto';
import type { AgentStrategyDocument } from '@api/collections/agent-strategies/schemas/agent-strategy.schema';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { resolveAgentPostLimits } from '@api/collections/agent-strategies/services/agent-strategy-cadence.util';
import { verifyBrandAccess } from '@api/collections/brands/controllers/brand-access.helpers';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { SkipRoles } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  RolesGuard,
  type RolesGuardRequest,
} from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { assertOwnerOrAdminWithSettingsGrant } from '@api/helpers/utils/auth/api-key-settings-grant.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ApiKeyScope } from '@genfeedai/contracts';
import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

function toSummary(agent: AgentStrategyDocument) {
  return {
    autoPublishEnabled: agent.publishPolicy?.autoPublishEnabled === true,
    dailyCreditBudget: agent.dailyCreditBudget,
    id: agent.id,
    isActive: agent.isActive,
    label: agent.label,
    platforms: agent.platforms ?? [],
    postsPerDay: resolveAgentPostLimits(agent)?.perDay ?? null,
    postsPerWeek: agent.postsPerWeek ?? null,
    publishingCeilingPerWeek: agent.publishingCeilingPerWeek ?? null,
    readyDraftReserve: agent.readyDraftReserve ?? null,
    runFrequency: agent.runFrequency ?? null,
    videoPreset: agent.videoPreset ?? null,
    videosPerDay: agent.videosPerDay ?? 0,
    weeklyCreditBudget: agent.weeklyCreditBudget,
  };
}

/**
 * A brand's content agents for an MCP connection that carries
 * `brand-settings:write`: read them, change the daily video plan, or pause one.
 * The owner or admin check reads the live membership, and the brand must be
 * visible to the caller, before an agent is read or changed.
 *
 * Creating and resuming stay on `/agent-strategies`: both bind the caller as
 * the schedule actor, and an agent bound to a connection's key would stop when
 * that key expires.
 */
@AutoSwagger()
@OrganizationModule('automation')
@AssignedBrandsOnly('content')
@Controller('brands/:brandId/content-agents')
export class BrandContentAgentsController {
  constructor(
    private readonly agentStrategiesService: AgentStrategiesService,
    private readonly brandsService: BrandsService,
    private readonly roles: RolesGuard,
  ) {}

  private async authorize(
    request: Request & RolesGuardRequest,
    user: AuthenticatedUser,
    brandId: string,
  ): Promise<void> {
    await assertOwnerOrAdminWithSettingsGrant(
      this.roles,
      request,
      ApiKeyScope.BRAND_SETTINGS_WRITE,
    );
    await verifyBrandAccess(this.brandsService, brandId, user);
  }

  private async assertAgentOfBrand(
    user: AuthenticatedUser,
    brandId: string,
    agentId: string,
  ): Promise<void> {
    const agent = await this.agentStrategiesService.findOneById(
      agentId,
      user.organizationId,
    );
    if (agent?.brandId !== brandId) {
      throw new NotFoundException('Agent', agentId);
    }
  }

  @Get()
  @TenantReadPolicy('mutating')
  @RequiredScopes(ApiKeyScope.BRAND_SETTINGS_WRITE, ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async list(
    @Req() request: Request & RolesGuardRequest,
    @CurrentUser() user: AuthenticatedUser,
    @Param('brandId') brandId: string,
  ) {
    await this.authorize(request, user, brandId);
    const agents = await this.agentStrategiesService.find(
      scopedWhere(user.organizationId, { brandId }),
    );
    return { data: agents.map(toSummary) };
  }

  /** Changes the plan only. The stored schedule actor stays as it is. */
  @Patch(':agentId/daily-video-plan')
  @RequiredScopes(ApiKeyScope.BRAND_SETTINGS_WRITE, ApiKeyScope.ADMIN)
  // The owner or admin check runs in the handler, without the role cap an API
  // key without `admin` gets.
  @SkipRoles()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateDailyVideoPlan(
    @Req() request: Request & RolesGuardRequest,
    @CurrentUser() user: AuthenticatedUser,
    @Param('brandId') brandId: string,
    @Param('agentId') agentId: string,
    @Body() plan: UpdateDailyVideoPlanDto,
  ) {
    await this.authorize(request, user, brandId);
    await this.assertAgentOfBrand(user, brandId, agentId);
    return {
      data: toSummary(await this.agentStrategiesService.patch(agentId, plan)),
    };
  }

  @Post(':agentId/pause')
  @RequiredScopes(ApiKeyScope.BRAND_SETTINGS_WRITE, ApiKeyScope.ADMIN)
  // Checked in the handler, as above.
  @SkipRoles()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async pause(
    @Req() request: Request & RolesGuardRequest,
    @CurrentUser() user: AuthenticatedUser,
    @Param('brandId') brandId: string,
    @Param('agentId') agentId: string,
  ) {
    await this.authorize(request, user, brandId);
    await this.assertAgentOfBrand(user, brandId, agentId);
    const paused = await this.agentStrategiesService.setActive(
      agentId,
      user.organizationId,
      false,
    );
    if (!paused) throw new NotFoundException('Agent', agentId);
    return { data: toSummary(paused) };
  }
}
