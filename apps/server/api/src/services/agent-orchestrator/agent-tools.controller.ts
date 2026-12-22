import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { UsersService } from '@api/collections/users/services/users.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { FeatureFlag } from '@api/feature-flag/feature-flag.decorator';
import { RequestTimeout } from '@api/helpers/decorators/request-timeout/request-timeout.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { assertApiKeyAgentToolBaselineAccess } from '@api/helpers/utils/auth/api-key-baseline-scope.util';
import { assertApiKeyAgentPublishingScope } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { assertMcpAccessModeAllowsTool } from '@api/helpers/utils/auth/mcp-access-mode.util';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { AgentScopeContextService } from '@api/index';
import {
  type AgentLocalTurnRef,
  AgentLocalTurnService,
} from '@api/services/agent-orchestrator/agent-local-turn.service';
import {
  AgentUntrustedContentGateService,
  UNTRUSTED_CONTENT_WITHHELD_NOTICE,
} from '@api/services/agent-orchestrator/agent-untrusted-content-gate.service';
import { EvaluateMcpToolResultDto } from '@api/services/agent-orchestrator/dto/evaluate-mcp-tool-result.dto';
import { ExecuteAgentToolDto } from '@api/services/agent-orchestrator/dto/execute-agent-tool.dto';
import { AgentScheduleApprovalService } from '@api/services/agent-orchestrator/tools/agent-schedule-approval.service';
import {
  AgentToolExecutorService,
  type ToolExecutionContext,
} from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  keyDefaultBrandId,
  leavesKeyBrandOpen,
} from '@api/services/agent-orchestrator/tools/agent-tool-key-brand.util';
import { buildAgentInitiatingPrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import type { CuratedActionName } from '@genfeedai/actions';
import {
  type CanonicalToolDefinition,
  canStartPublishingSchedule,
  describeMissingMcpBrand,
  getToolByName,
  getToolsForSurface,
  isMcpBrandRequiredTool,
  isMcpBrandRequiredWhenMultipleTool,
  type McpBrandOption,
  readMcpBrandId,
} from '@genfeedai/actions';
import { ActionOrigin } from '@genfeedai/contracts';
import {
  type AgentToolResult,
  isAgentUntrustedContentSource,
  readAgentUntrustedContentSource,
} from '@genfeedai/contracts/interfaces';
import { agentToolApiTimeoutMs } from '@genfeedai/mcp-kit';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/** Admin tools whose handler enforces the organization owner/admin role. */
const ORGANIZATION_ROLE_CHECKED_TOOLS: ReadonlySet<string> = new Set([
  'create_brand_from_url',
]);

@ApiTags('Agent Tools')
@FeatureFlag('agent')
@Controller('agent-tools')
export class AgentToolsController {
  constructor(
    private readonly executor: AgentToolExecutorService,
    private readonly usersService: UsersService,
    private readonly loggerService: LoggerService,
    private readonly untrustedContentGate: AgentUntrustedContentGateService,
    private readonly agentScopeContextService: AgentScopeContextService,
    private readonly localTurn: AgentLocalTurnService,
    private readonly scheduleApproval: AgentScheduleApprovalService,
  ) {}

  /**
   * Whether this call would put publishing on a schedule. The MCP server asks
   * before it runs a tool that writes a schedule, and queues the call for the
   * person's approval when it would.
   */
  @Post(':name/schedule-approval')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary: 'Check whether a tool call needs schedule approval',
  })
  async readScheduleApproval(
    @Param('name') name: string,
    @Body() body: ExecuteAgentToolDto,
    @CurrentUser() user: User,
  ) {
    assertMcpAccessModeAllowsTool(user, name, 'agent');
    assertApiKeyAgentToolBaselineAccess(user, name, body.parameters ?? {});
    if (!isAgentToolName(name) || !canStartPublishingSchedule(name)) {
      throw new BadRequestException(`Tool ${name} starts no schedule`);
    }
    const requirement = await this.scheduleApproval.resolve(
      name,
      body.parameters ?? {},
      { organizationId: this.resolveOrganizationId(user) },
    );
    return {
      requiresApproval: requirement !== null,
      workflowFingerprint: requirement?.workflowFingerprint,
    };
  }

  @Post(':name/execute')
  @RequestTimeout(({ name }) => agentToolApiTimeoutMs(name))
  @ApiKeyReadAccess()
  @ApiOperation({
    summary: 'Execute a canonical agent tool by name',
  })
  async execute(
    @Param('name') name: string,
    @Body() body: ExecuteAgentToolDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    assertMcpAccessModeAllowsTool(user, name, 'agent');
    assertApiKeyAgentToolBaselineAccess(user, name, body.parameters ?? {});
    assertApiKeyAgentPublishingScope(user, name, body.parameters ?? {});

    try {
      const tool = getToolByName(name);
      if (!tool) {
        throw new NotFoundException({ message: `Unknown tool: ${name}` });
      }

      if (!tool.surfaces.agent && !tool.surfaces.mcp) {
        throw new ForbiddenException(`Tool ${name} is not callable`);
      }

      if (tool.requiredRole !== 'user') {
        const isSuperAdmin = getIsSuperAdmin(user, request);
        if (tool.requiredRole === 'superadmin' && !isSuperAdmin) {
          throw new ForbiddenException(`Tool ${name} requires superadmin`);
        }
        // An organization-admin tool must prove the caller's owner or admin
        // role in the acting organization itself; the platform superadmin
        // flag says nothing about that. Every other admin tool stays
        // superadmin-only.
        if (
          tool.requiredRole === 'admin' &&
          !isSuperAdmin &&
          !ORGANIZATION_ROLE_CHECKED_TOOLS.has(name)
        ) {
          throw new ForbiddenException(`Tool ${name} requires admin`);
        }
      }

      const organizationId = this.resolveOrganizationId(user);
      const userId = await this.resolveDatabaseUserId(user);
      // Never spread client input into the context: the executor trusts fields
      // such as validatedScope, creditGovernance and isWorkflowScoped. The DTO
      // whitelists the one client-settable field; all else is server-derived.
      const approvedApprovalId = body.context?.approvedApprovalId;
      // The caller's brand is a requested value, never the authority: prove it
      // belongs to the authenticated organization before it reaches a tool.
      const brandId = body.context?.brandId;
      if (brandId) {
        await this.agentScopeContextService.assertBrandAuthorized(brandId, {
          userId,
          organizationId,
          isApiKey: user.isApiKey,
          apiKeyId: user.apiKeyId,
          scopes: user.scopes,
        });
      }

      // A call made for a turn on the member's own CLI names its thread and
      // turn. The thread is proved theirs before any tool runs.
      const localTurn = await this.resolveLocalTurn(
        user,
        organizationId,
        userId,
        body.context,
      );

      const context: ToolExecutionContext = {
        generationEntry: getActionOriginContext().generationEntry,
        ...(brandId ? { brandId } : {}),
        apiKeyContext: user,
        initiatingPrincipal: buildAgentInitiatingPrincipal({
          auth: user,
          organizationId,
          userId,
        }),
        approvedApprovalId,
        approvalReviewerAuthorized:
          Boolean(approvedApprovalId) && getIsSuperAdmin(user, request),
        hostSupportsApproval: Boolean(approvedApprovalId),
        organizationId,
        userId,
      };

      if (!isAgentToolName(name)) {
        throw new BadRequestException(
          `Tool ${name} has no agent executor wired up`,
        );
      }

      const brand = await this.resolveToolBrand(
        tool,
        user,
        body.parameters ?? {},
        context,
      );
      if ('refusal' in brand) {
        return brand.refusal;
      }
      const { parameters } = brand;

      const result = await this.executor.executeTool(name, parameters, context);
      const gated = await this.evaluateMcpResult(
        name,
        JSON.stringify(result),
        organizationId,
        userId,
      );
      if (gated.outcome === 'withheld') {
        return {
          success: false,
          error: UNTRUSTED_CONTENT_WITHHELD_NOTICE,
          creditsUsed: result.creditsUsed,
        } satisfies AgentToolResult;
      }
      if (localTurn?.ref && result.nextActions?.length) {
        await this.localTurn.keep(localTurn.ref, result.nextActions, brandId);
      }
      return result;
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'agentToolExecute',
      );
    }
  }

  // The member's own thread: a superadmin's organization override is refused.
  @TenantReadPolicy('owner')
  @Get('local-turns/:threadId/:turnId/cards')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary:
      'The cards the tools of a local CLI turn returned so far, in the order they ran',
  })
  async localTurnCards(
    @Param('threadId') threadId: string,
    @Param('turnId') turnId: string,
    @CurrentUser() user: User,
  ) {
    try {
      const turn = await this.resolveLocalTurn(
        user,
        this.resolveOrganizationId(user),
        await this.resolveDatabaseUserId(user),
        { threadId, turnId },
      );
      if (!turn) {
        throw new BadRequestException('threadId and turnId are required');
      }
      return {
        uiActions: await this.localTurn.read(turn.ref, turn.brandIds),
      };
    } catch (error: unknown) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'agentLocalTurnCards',
      );
    }
  }

  private async resolveLocalTurn(
    user: User,
    organizationId: string,
    userId: string,
    context: { threadId?: string; turnId?: string } | undefined,
  ): Promise<{
    brandIds: string[] | undefined;
    ref: AgentLocalTurnRef;
  } | null> {
    if (!context?.threadId && !context?.turnId) {
      return null;
    }
    if (!context.threadId || !context.turnId) {
      throw new BadRequestException(
        'A local turn names both its thread and its turn.',
      );
    }
    const ref: AgentLocalTurnRef = {
      organizationId,
      threadId: context.threadId,
      turnId: context.turnId,
      userId,
    };
    const brandIds = await this.localTurn.assertOwner(user, ref);
    return { brandIds, ref };
  }

  /**
   * The parameters a tool runs with once its brand is settled, or the refusal
   * that asks the caller to name one.
   */
  private async resolveToolBrand(
    tool: CanonicalToolDefinition,
    user: User,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<
    { parameters: Record<string, unknown> } | { refusal: AgentToolResult }
  > {
    const { name } = tool;
    const isMcp = getActionOriginContext().origin === ActionOrigin.MCP;

    // MCP callers always name the brand (#5786); the MCP server enforces the
    // same rule first, this keeps direct MCP-origin API calls from guessing one.
    if (isMcp && isMcpBrandRequiredTool(name) && !readMcpBrandId(parameters)) {
      return { refusal: await this.brandRequiredResult(name, context) };
    }

    let resolved = parameters;
    // A draft names its brand when the organization has several (#10071). A
    // single brand is filled in so the draft is never left unattached.
    if (
      isMcp &&
      isMcpBrandRequiredWhenMultipleTool(name) &&
      !readMcpBrandId(resolved)
    ) {
      const brands = await this.listCallerBrands(context);
      if (brands.length > 1) {
        return { refusal: this.brandRequiredFailure(name, brands) };
      }
      if (brands.length === 1) {
        // The executor authorizes this brand like any caller-supplied one.
        resolved = { ...resolved, brandId: brands[0].id };
      }
    }

    // A brand-limited key's call that names no brand acts in the key's own,
    // so no tool reads across brands.
    if (
      user.allowedBrandIds &&
      leavesKeyBrandOpen(tool, context.brandId, resolved)
    ) {
      const keyBrandId = keyDefaultBrandId(user);
      if (!keyBrandId) {
        return { refusal: await this.brandRequiredResult(name, context) };
      }
      resolved = { ...resolved, brandId: keyBrandId };
    }

    return { parameters: resolved };
  }

  private async brandRequiredResult(
    name: string,
    context: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return this.brandRequiredFailure(
      name,
      await this.listCallerBrands(context),
    );
  }

  private async listCallerBrands(
    context: ToolExecutionContext,
  ): Promise<McpBrandOption[]> {
    const listing = await this.executor.executeTool('get_brands', {}, context);
    const entries =
      listing.success &&
      listing.data !== null &&
      typeof listing.data === 'object' &&
      Array.isArray((listing.data as { brands?: unknown }).brands)
        ? ((listing.data as { brands: unknown[] }).brands as unknown[])
        : [];
    return entries.flatMap((entry): McpBrandOption[] => {
      if (entry === null || typeof entry !== 'object') return [];
      const brand = entry as Record<string, unknown>;
      if (typeof brand.id !== 'string') return [];
      const label = [brand.label, brand.name].find(
        (value): value is string =>
          typeof value === 'string' && value.trim().length > 0,
      );
      return [{ id: brand.id, label: label ?? brand.id }];
    });
  }

  private brandRequiredFailure(
    name: string,
    brands: McpBrandOption[],
  ): AgentToolResult {
    return {
      creditsUsed: 0,
      data: { brands, recoveryAction: 'select_brand' },
      error: describeMissingMcpBrand(name, brands),
      success: false,
    };
  }

  @Post(':name/result-gate')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary: 'Classify an authenticated MCP tool result observation',
  })
  async resultGate(
    @Param('name') name: string,
    @Body() body: EvaluateMcpToolResultDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    const organizationId = this.resolveOrganizationId(user);
    const userId = await this.resolveDatabaseUserId(user);
    const tool = getToolByName(name);
    if (!tool)
      throw new NotFoundException({ message: `Unknown tool: ${name}` });
    if (
      !tool.surfaces.mcp ||
      !isAgentUntrustedContentSource(readAgentUntrustedContentSource(name))
    ) {
      throw new ForbiddenException(
        `Tool ${name} has no external MCP result surface`,
      );
    }
    if (tool.requiredRole !== 'user' && !getIsSuperAdmin(user, request)) {
      throw new ForbiddenException(
        `Tool ${name} requires ${tool.requiredRole}`,
      );
    }
    return this.evaluateMcpResult(
      name,
      body.content,
      organizationId,
      userId,
      body.isPartial === true,
    );
  }

  private evaluateMcpResult(
    name: string,
    content: string,
    organizationId: string,
    userId: string,
    isContentPartial = false,
  ) {
    return this.untrustedContentGate.evaluateToolResult({
      brandId: null,
      content,
      context: { organizationId, userId },
      isContentPartial,
      origin: 'mcp',
      threadId: null,
      toolCallId: name,
      toolName: name,
    });
  }

  private resolveOrganizationId(user: User): string {
    const organization = user?.organizationId;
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

    return String(dbUser.id);
  }
}

function isAgentToolName(name: string): name is CuratedActionName {
  return (
    getToolsForSurface('agent').map((tool) => tool.name) as string[]
  ).includes(name);
}
