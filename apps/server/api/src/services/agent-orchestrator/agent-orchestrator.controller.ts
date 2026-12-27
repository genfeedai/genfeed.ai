import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateAgentGoalDto } from '@api/collections/agent-goals/dto/create-agent-goal.dto';
import { UpdateAgentGoalDto } from '@api/collections/agent-goals/dto/update-agent-goal.dto';
import { AgentGoalsService } from '@api/collections/agent-goals/services/agent-goals.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { SocialInboxService } from '@api/collections/social-inbox/services/social-inbox.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { AgentModelAccessService } from '@api/services/agent-orchestrator/agent-model-access.service';
import { AgentOrchestratorService } from '@api/services/agent-orchestrator/agent-orchestrator.service';
import { AgentChatBodyDto } from '@api/services/agent-orchestrator/dto/agent-chat-body.dto';
import type { AgentPageContext } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { buildAgentInitiatingPrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import {
  authorizeResearchFindingReferences,
  isAuthorizedAnalyticsQueryReference,
} from '@api/services/agent-orchestrator/utils/agent-page-context-authorization.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { IAgentCreditsInfo } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

@ApiTags('Agent')
@FeatureFlag('agent')
@Controller('agent')
export class AgentOrchestratorController {
  constructor(
    private readonly orchestratorService: AgentOrchestratorService,
    private readonly agentChatModelRegistry: AgentChatModelRegistryService,
    private readonly agentModelAccessService: AgentModelAccessService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly agentGoalsService: AgentGoalsService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
    @Optional()
    private readonly socialInboxService?: SocialInboxService,
  ) {}

  @WithoutBrandLimit('own-conversation')
  @Post('threads/turns')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Start an agent turn in a new or provided thread' })
  async createTurn(@Body() body: AgentChatBodyDto, @CurrentUser() user: User) {
    return this.runAgentTurn(body, user);
  }

  @WithoutBrandLimit('own-conversation')
  @Post('threads/:threadId/turns')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Start an agent turn in a thread' })
  async createThreadTurn(
    @Param('threadId') threadId: string,
    @Body() body: AgentChatBodyDto,
    @CurrentUser() user: User,
  ) {
    return this.runAgentTurn(body, user, threadId);
  }

  @WithoutBrandLimit('own-conversation')
  @Post('threads/turns/stream')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @HttpCode(202)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Start a streaming agent turn in a new or provided thread',
  })
  async createTurnStream(
    @Body() body: AgentChatBodyDto,
    @CurrentUser() user: User,
  ) {
    return this.runAgentTurnStream(body, user);
  }

  @WithoutBrandLimit('own-conversation')
  @Post('threads/:threadId/turns/stream')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @HttpCode(202)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({ summary: 'Start a streaming agent turn in a thread' })
  async createThreadTurnStream(
    @Param('threadId') threadId: string,
    @Body() body: AgentChatBodyDto,
    @CurrentUser() user: User,
  ) {
    return this.runAgentTurnStream(body, user, threadId);
  }

  private async runAgentTurn(
    body: AgentChatBodyDto,
    user: User,
    routeThreadId?: string,
  ) {
    try {
      const request = this.resolveAgentChatBody(body, routeThreadId);
      const organization = this.resolveOrganizationId(user);
      const dbUserId = await this.resolveDatabaseUserId(user);
      const authorizedRequest = await this.resolveAuthorizedAgentChatBody(
        request,
        user,
        organization,
        dbUserId,
      );

      const result = await this.orchestratorService.chat(authorizedRequest, {
        apiKeyContext: user,
        initiatingPrincipal: buildAgentInitiatingPrincipal({
          auth: user,
          organizationId: organization,
          userId: dbUserId,
        }),
        organizationId: organization,
        userId: dbUserId,
      });

      return result;
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'agentChat');
    }
  }

  private async runAgentTurnStream(
    body: AgentChatBodyDto,
    user: User,
    routeThreadId?: string,
  ) {
    try {
      const request = this.resolveAgentChatBody(body, routeThreadId);
      const organization = this.resolveOrganizationId(user);
      const dbUserId = await this.resolveDatabaseUserId(user);
      const authorizedRequest = await this.resolveAuthorizedAgentChatBody(
        request,
        user,
        organization,
        dbUserId,
      );

      const result = await this.orchestratorService.acceptChatStream(
        authorizedRequest,
        {
          apiKeyContext: user,
          initiatingPrincipal: buildAgentInitiatingPrincipal({
            auth: user,
            organizationId: organization,
            userId: dbUserId,
          }),
          organizationId: organization,
          userId: dbUserId,
        },
      );

      return result;
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'agentChatStream');
    }
  }

  private resolveAgentChatBody(
    body: AgentChatBodyDto,
    routeThreadId?: string,
  ): AgentChatBodyDto {
    if (routeThreadId && body.threadId && body.threadId !== routeThreadId) {
      throw new BadRequestException(
        'Request body threadId must match route threadId.',
      );
    }

    const pageContext = body.pageContext ? { ...body.pageContext } : undefined;
    if (pageContext) {
      delete pageContext.authorizedSocialContext;
    }

    return {
      artifactReferences: body.artifactReferences,
      attachments: body.attachments,
      brandId: body.brandId,
      clientRequestId: body.clientRequestId,
      content: body.content,
      expectedContextVersion: body.expectedContextVersion,
      generationMode: body.generationMode,
      generationSettings: body.generationSettings,
      hostSupportsApproval: body.hostSupportsApproval,
      knowledgeSelection: body.knowledgeSelection,
      model: body.model,
      modelChoices: body.modelChoices,
      pageContext,
      agentMode: body.agentMode,
      agentType: body.agentType,
      requestedSkillSlugs: body.requestedSkillSlugs,
      source: body.source,
      threadId: routeThreadId ?? body.threadId,
    };
  }

  private async resolveAuthorizedAgentChatBody(
    body: AgentChatBodyDto,
    user: User,
    organizationId: string,
    userId: string,
  ): Promise<AgentChatBodyDto> {
    const pageContext = body.pageContext;
    if (!pageContext) {
      return body;
    }

    const brandId = user.brandId;
    const authorizationScope = {
      ...(brandId ? { brandId } : {}),
      organizationId,
    };
    if (
      pageContext.analyticsQuery &&
      (body.brandId !== brandId ||
        !isAuthorizedAnalyticsQueryReference(
          pageContext.analyticsQuery,
          authorizationScope,
        ))
    ) {
      throw new BadRequestException(
        'Analytics query references require the current authorized scope.',
      );
    }

    let authorizedPageContext: AgentPageContext = { ...pageContext };
    if (pageContext.researchReferences !== undefined) {
      const researchReferences = authorizeResearchFindingReferences(
        pageContext.researchReferences,
        authorizationScope,
      );
      if (!researchReferences || body.brandId !== brandId) {
        throw new BadRequestException(
          'Research references require the current authorized brand context.',
        );
      }
      authorizedPageContext = {
        ...authorizedPageContext,
        researchReferences: [...researchReferences],
      };
    }

    const references = pageContext.socialReferences;
    if (!references?.length) {
      return { ...body, pageContext: authorizedPageContext };
    }
    if (!brandId || body.brandId !== brandId || !this.socialInboxService) {
      throw new BadRequestException(
        'Social inbox references require the current authorized brand context.',
      );
    }
    const { context: authorizedSocialContext, references: socialReferences } =
      await this.socialInboxService.resolveAgentContextReferences(
        { brandId, organizationId, userId },
        references,
      );

    return {
      ...body,
      pageContext: {
        ...authorizedPageContext,
        authorizedSocialContext,
        socialReferences,
      },
    };
  }

  @WithoutBrandLimit('own-conversation')
  @TenantReadPolicy('selected')
  @Get('credits')
  @ApiOperation({
    summary:
      'Get credits balance, model access, and estimated credits per message',
  })
  async getCredits(@CurrentUser() user: User): Promise<IAgentCreditsInfo> {
    try {
      const organization = resolveTenantReadScope({
        organizationId: this.resolveOrganizationId(user),
        brandId: user.brandId,
      }).organizationId;
      const [balance, modelAccess, modelCosts] = await Promise.all([
        this.creditsUtilsService.getOrganizationCreditsBalance(organization),
        this.agentModelAccessService.resolveAccess(organization),
        this.agentChatModelRegistry.getMessageCostEstimatesMap(organization),
      ]);

      return { balance, modelAccess, modelCosts };
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'agentGetCredits');
    }
  }

  @TenantReadPolicy('selected')
  @Get('goals')
  @AssignedBrandsOnly()
  @ApiOperation({ summary: 'List agent goals for the current organization' })
  async listGoals(
    @CurrentUser() user: User,
    @Query('brandId') brandId?: string,
  ) {
    try {
      const organization = resolveTenantReadScope({
        organizationId: this.resolveOrganizationId(user),
        brandId: user.brandId,
      }).organizationId;
      return await this.agentGoalsService.list(organization, brandId);
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'agentListGoals');
    }
  }

  @Post('goals')
  @AssignedBrandsOnly()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    summary: 'Create an agent goal for the current organization',
  })
  async createGoal(
    @Body() body: CreateAgentGoalDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organization = this.resolveOrganizationId(user);
      const dbUserId = await this.resolveDatabaseUserId(user);
      return await this.agentGoalsService.create(body, organization, dbUserId);
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'agentCreateGoal');
    }
  }

  @TenantReadPolicy('mutating')
  @Get('goals/:goalId')
  @AssignedBrandsOnly()
  @ApiOperation({ summary: 'Get current agent goal progress' })
  async getGoal(@Param('goalId') goalId: string, @CurrentUser() user: User) {
    try {
      const organization = this.resolveOrganizationId(user);
      return await this.agentGoalsService.refreshProgress(goalId, organization);
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'agentGetGoal');
    }
  }

  @Patch('goals/:goalId')
  @AssignedBrandsOnly()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Update an agent goal' })
  async updateGoal(
    @Param('goalId') goalId: string,
    @Body() body: UpdateAgentGoalDto,
    @CurrentUser() user: User,
  ) {
    try {
      const organization = this.resolveOrganizationId(user);
      return await this.agentGoalsService.update(goalId, body, organization);
    } catch (error: unknown) {
      return ErrorResponse.handle(error, this.loggerService, 'agentUpdateGoal');
    }
  }

  private resolveOrganizationId(user: User): string {
    const organization = user.organizationId;
    if (!organization) {
      throw new UnauthorizedException(
        'Invalid organization context. Please sign in again.',
      );
    }
    return organization;
  }

  private async resolveDatabaseUserId(user: User): Promise<string> {
    const metadataUserId = user.userId ?? user.id;
    if (metadataUserId) {
      return metadataUserId;
    }

    const userId = user.id;
    if (!userId) {
      throw new UnauthorizedException(
        'Missing user identity. Please sign in again.',
      );
    }

    const dbUser = await this.usersService.findOne({ id: userId }, []);
    if (!dbUser?.id) {
      throw new UnauthorizedException('User account not found');
    }

    const databaseUserId = String(dbUser.id);
    if (!databaseUserId) {
      throw new UnauthorizedException('Invalid user account reference');
    }

    return databaseUserId;
  }
}
