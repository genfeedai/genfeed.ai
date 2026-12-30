import {
  createAvailabilityRewriter,
  getToolByName,
  getToolsForSurface,
  isToolAllowedInMcpAccessMode,
  type McpDeclaredRun,
  McpToolInputError,
  type McpToolOutput,
  toMcpTools,
} from '@genfeedai/actions';
import { formatAgentError } from '@genfeedai/agent/server';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IScheduledReleaseBatchItemError } from '@genfeedai/contracts/interfaces';
import { type AgentToolResult } from '@genfeedai/contracts/interfaces';
import { CDN_BASE_URL, serializeMediaArtifact } from '@genfeedai/helpers';
import {
  filterToolsByRole,
  type McpAccessMode,
  type McpRole,
} from '@genfeedai/mcp-kit';
import { DM_SANS_FONT_RESOURCE_PATH } from '@genfeedai/ui/static/font';
import { readKnowledgeSearchReceipts } from '@genfeedai/utils/knowledge/knowledge-receipt.util';
import { LoggerService } from '@libs/logger/logger.service';
import { ConfigService } from '@mcp/config/config.service';
import { McpAuthGuard } from '@mcp/guards/mcp-auth.guard';
import {
  MCP_RESOURCES,
  McpResourceUri,
  PUBLIC_MCP_RESOURCES,
} from '@mcp/mcp/resource-catalog';
import { getPublicAppUrl, getPublicMcpUrl } from '@mcp/mcp/setup-page';
import {
  isAdsGatewayTool,
  isGoogleAdsTool,
  isMetaAdsTool,
  isTikTokAdsTool,
} from '@mcp/services/ads-tool-names.util';
import { ClientService } from '@mcp/services/client.service';
import { executeAgentToolCall } from '@mcp/services/execute-agent-tool-call.util';
import { withAccountOrganizations } from '@mcp/services/mcp-account-organizations.util';
import {
  readMcpPublishApproval,
  requiresMcpAgentConfirmation,
  requiresMcpToolApproval,
  undeclaredRunRefusal,
} from '@mcp/services/mcp-approval-gate.util';
import { McpApprovalRunner } from '@mcp/services/mcp-approval-runner.util';
import {
  isBrandContextUri,
  readBrandContextResource,
} from '@mcp/services/mcp-brand-context-resource.util';
import {
  resolveMcpBrandGate,
  routeBrandCreationCall,
} from '@mcp/services/mcp-brand-gate.util';
import { nameBrands } from '@mcp/services/mcp-brand-named-result.util';
import { listCallerBrands } from '@mcp/services/mcp-caller-brands.util';
import type { CardApprovalProofs } from '@mcp/services/mcp-card-approval-proof.util';
import { isCardDirectAnswerEnabled } from '@mcp/services/mcp-card-direct-answer.util';
import {
  assertCatalogWorkflow,
  resolveAuthorizedMcpCatalogCall,
  validateMcpCatalogDispatchCoverage,
} from '@mcp/services/mcp-catalog-call.util';
import { unavailableInConnectorMessage } from '@mcp/services/mcp-connector-message.util';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
import { firstPaymentRefusal } from '@mcp/services/mcp-first-payment-refusal.util';
import type { McpLocalTurn } from '@mcp/services/mcp-local-turn.util';
import { runInLocalTurnOrganization } from '@mcp/services/mcp-local-turn-organization.util';
import { toNativeMcpMediaResult } from '@mcp/services/mcp-media-result.util';
import { runInNamedOrganization } from '@mcp/services/mcp-organization-call.util';
import {
  readConversationConfirmation,
  unconfirmedResult,
} from '@mcp/services/mcp-policy-preview.util';
import { describeToolArguments } from '@mcp/services/mcp-request-event.util';
import {
  agentGuideResource,
  jsonResource,
  markdownResource,
} from '@mcp/services/mcp-resource-contents.util';
import { withScannedBrandLogo } from '@mcp/services/mcp-scanned-brand-logo.util';
import { isScheduleReviewCall } from '@mcp/services/mcp-schedule-review.util';
import {
  prepareToolBatch,
  withOmittedReleases,
} from '@mcp/services/mcp-scheduled-batch.util';
import {
  finalizeMcpToolResult,
  withWorkflowReviewResult,
} from '@mcp/services/mcp-tool-result.util';
import { namesYoutubeTarget } from '@mcp/services/mcp-youtube-approval.util';
import {
  ACCOUNT_MANAGEMENT_TOOL_NAMES,
  AGENT_CHAT_TOOL_NAMES,
  AGENT_EXECUTOR_TOOL_NAMES,
  type ExecutorKind,
  PRE_DISPATCH_TOOL_NAMES,
  WORKFLOW_CONTROL_TOOL_NAMES,
} from '@mcp/services/tool-executor-kinds';
import type { McpApprovalAnswer } from '@mcp/shared/interfaces/approval.interface';
import type { CardDirectAnswers } from '@mcp/shared/interfaces/mcp-card-direct-answer.interface';
import type { McpResource } from '@mcp/shared/interfaces/mcp-resource.interface';
import type { SchedulerToolOptions } from '@mcp/shared/interfaces/scheduler-tool.interface';
import type { UngrantedTool } from '@mcp/shared/interfaces/tool-discovery.interface';
import { accountToolText } from '@mcp/shared/utils/tool-result-text.util';
import { handleAccountManagementTool } from '@mcp/tools/account-management.tool';
import { handleAdsGatewayTool } from '@mcp/tools/ads-gateway.tool';
import { handleAgentChatTool } from '@mcp/tools/agent-chat.tool';
import {
  ANALYTICS_TOOL_NAMES,
  handleAnalyticsTool,
} from '@mcp/tools/analytics.tool';
import { handleBrandKitTool } from '@mcp/tools/brand-kit.tool';
import {
  CLIPPER_PROJECTS_TOOL_NAMES,
  handleClipperProjectsTool,
} from '@mcp/tools/clipper-projects.tool';
import { CONTENT_TOOL_NAMES, handleContentTool } from '@mcp/tools/content.tool';
import { handleGoogleAdsTool } from '@mcp/tools/google-ads.tool';
import {
  isMcpToolRefusal,
  McpUpstreamError,
  mcpToolErrorResult,
  toMcpToolErrorResult,
} from '@mcp/tools/mcp-tool-error';
import { handleMetaAdsTool } from '@mcp/tools/meta-ads.tool';
import {
  handleModels3dTool,
  MODELS3D_TOOL_NAMES,
} from '@mcp/tools/models3d.tool';
import {
  ONBOARDING_TOOL_NAMES,
  resolveOnboardBrandCall,
} from '@mcp/tools/onboarding.tool';
import {
  handleOperatorTool,
  OPERATOR_TOOL_NAMES,
} from '@mcp/tools/operator.tool';
import {
  handleBrandSettingsTool,
  handleChannelSettingsTool,
  handleContentAgentTool,
  handleOrganizationSettingsTool,
} from '@mcp/tools/owner-settings.tool';
import { handlePresetTool, PRESET_TOOL_NAMES } from '@mcp/tools/presets.tool';
import { handleRemixTool, REMIX_TOOL_NAMES } from '@mcp/tools/remix.tool';
import { mcpToolFailureResult } from '@mcp/tools/requested-organization.util';
import {
  handleSchedulerTool,
  SCHEDULER_TOOL_NAMES,
} from '@mcp/tools/scheduler.tool';
import {
  handleSkillsProTool,
  SKILLS_PRO_TOOL_NAMES,
} from '@mcp/tools/skills-pro.tool';
import {
  handleSocialMessagesTool,
  SOCIAL_MESSAGES_TOOL_NAMES,
} from '@mcp/tools/social-messages.tool';
import {
  handleStoryboardTool,
  STORYBOARD_TOOL_NAMES,
} from '@mcp/tools/storyboard.tool';
import { handleTikTokAdsTool } from '@mcp/tools/tiktok-ads.tool';
import {
  handleToolDiscoveryTool,
  TOOL_DISCOVERY_TOOL_NAMES,
} from '@mcp/tools/tool-discovery.tool';
import { handleWorkflowControlTool } from '@mcp/tools/workflow-control.tool';
import {
  handleWorkflowStatusTool,
  WORKFLOW_STATUS_TOOL_NAMES,
} from '@mcp/tools/workflow-status.tool';
import {
  handleWorkspaceAppTool,
  WORKSPACE_APP_TOOL_NAMES,
} from '@mcp/tools/workspace-app.tool';
import { withCardActions } from '@mcp/ui/card-action-views';
import { cardResource } from '@mcp/ui/card-app';
import {
  isContentCardsUri,
  MCP_CARD_RESOURCE_HASH,
  withCardMetadata,
} from '@mcp/ui/card-data';
import { dataToolResult } from '@mcp/ui/card-text';
import { Injectable, type OnModuleInit, Optional } from '@nestjs/common';
import {
  type McpPermissions,
  permissionDenial,
  ungrantedTools,
  visibleTools,
} from './mcp-permissions';

interface ToolCallParams {
  name: string;
  arguments: Record<string, unknown>;
  /** The requester's answer to this call's approval prompt (#9647). */
  approvalAnswer?: McpApprovalAnswer;
  /** What the tool that starts this workflow run says about it. */
  declaredRun?: McpDeclaredRun;
  /**
   * The catalog workflows this connection can run. Set, the reads that list
   * workflows answer with these only.
   */
  runnableWorkflows?: ReadonlySet<string>;
}

interface AllowedToolRun {
  /** Releases of a batch that were refused, named in the answer. */
  invalid: IScheduledReleaseBatchItemError[];
  isConversationConfirmed: boolean;
  runnableWorkflows?: ReadonlySet<string>;
}

interface ResourceReadParams {
  uri: string;
}

@Injectable()
export class ToolRegistryService implements OnModuleInit {
  /**
   * Boot-time drift guard. The DI singleton (registered in `McpGenfeedAiModule`)
   * runs this once at startup; a failure crashes boot so the `/v1/health` check
   * stays red and the deploy is blocked — far better than shipping a tool the
   * server advertises but cannot execute. Per-request `new ToolRegistryService`
   * instances do not trigger this (no Nest lifecycle), so there is no per-call
   * cost.
   */
  onModuleInit(): void {
    ToolRegistryService.validateDispatchCoverage();
  }

  /**
   * Assert the canonical registry and this service cannot silently drift:
   * (1) every MCP-surfaced tool classifies to a real executor, and
   * (2) every MCP-surfaced approval-required tool still classifies (a stale
   * catalog policy must not advertise a write the server cannot resume).
   */
  static validateDispatchCoverage(): void {
    validateMcpCatalogDispatchCoverage(
      (name) => ToolRegistryService.classify(name),
      PRE_DISPATCH_TOOL_NAMES,
    );
  }

  constructor(
    private readonly clientService: ClientService,
    private readonly logger: LoggerService,
    // Per-request callers (`StreamableHttpService.buildServer`) pass the
    // authenticated caller's role via `new ToolRegistryService(...)`. When
    // resolved as a DI singleton (`McpController`'s REST mirror), there is no
    // per-request role, so it falls back to `'user'` — deny-by-default for
    // admin tools.
    @Optional() private readonly requestRole: McpRole = 'user',
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly requestAccessMode: McpAccessMode = 'standard',
    // Whether the connection may act in all of the user's organizations, from
    // the identity check. Only then does a call have to name its organization.
    @Optional()
    private readonly requestCanSwitchOrganizations: boolean = false,
    // Proofs that a click came from the approval card (#9754); absent where
    // there is no card or no member to bind them to.
    @Optional() private readonly cardApprovalProofs?: CardApprovalProofs,
    // The thread and turn of a conversation on the caller's own CLI: the API
    // keeps the cards of each agent tool call for them.
    @Optional() private readonly localTurn?: McpLocalTurn,
    // Tickets for the card to answer over HTTPS instead of a host tool call
    // (#13248); absent unless the flag is on and the caller used an API key.
    @Optional() private readonly cardDirectAnswers?: CardDirectAnswers,
    @Optional() private readonly permissions?: McpPermissions,
  ) {}

  /** What a call awaiting the person's yes reads. A getter: es2022 field initialisers run before parameter properties. */
  private get preview() {
    return { client: this.clientService, logger: this.logger };
  }

  /**
   * Every MCP-surfaced tool, unfiltered. Prefer {@link getToolsForRole} for
   * anything a client sees — an unfiltered list advertises tools the caller
   * cannot invoke.
   */
  getAllTools(): McpToolOutput[] {
    return toMcpTools(getToolsForSurface('mcp'))
      .filter((tool) =>
        isToolAllowedInMcpAccessMode(this.requestAccessMode, tool.name),
      )
      .map(withCardMetadata);
  }

  /**
   * Every tool a role may invoke on an endpoint. Narrow the catalog to the request grant on both transports.
   * `handleToolCall` still gates each call by role.
   */
  getToolsForRole(
    role: McpRole,
    accessMode: McpAccessMode = this.requestAccessMode,
    permissions = this.permissions,
  ): McpToolOutput[] {
    const tools = this.getRoleCatalog(role, accessMode);
    return permissions ? visibleTools(tools, permissions, accessMode) : tools;
  }

  private getRoleCatalog(
    role: McpRole,
    accessMode: McpAccessMode,
  ): McpToolOutput[] {
    return filterToolsByRole(
      toMcpTools(getToolsForSurface('mcp'))
        .filter((tool) => isToolAllowedInMcpAccessMode(accessMode, tool.name))
        .map(withCardMetadata),
      role,
    );
  }

  /** The tools this connection lists. */
  getTools(): McpToolOutput[] {
    return this.getToolsForRole(this.requestRole);
  }

  /**
   * Text for this connection's model, which names no tool it does not list. A
   * signed-out caller reads what signing in gives it.
   */
  describeAvailability(text: string): string {
    if (!this.permissions || this.permissions.anonymous) return text;
    return createAvailabilityRewriter(
      this.getRoleCatalog(this.requestRole, this.requestAccessMode),
      this.getTools(),
    )(text);
  }

  /** The tools this connection would list had it been granted their scope. */
  get ungrantedTools(): UngrantedTool[] {
    if (!this.permissions) return [];
    return ungrantedTools(
      this.getRoleCatalog(this.requestRole, this.requestAccessMode),
      this.permissions,
      this.requestAccessMode,
    );
  }

  getResources(): McpResource[] {
    return [...MCP_RESOURCES];
  }

  getPublicResources(): McpResource[] {
    return [...PUBLIC_MCP_RESOURCES];
  }

  /**
   * A call names its organization (see requested-organization.util). On a
   * connection that covers several organizations a call that names none is
   * refused with the list, never answered from a default. The call of a local
   * CLI turn runs in the organization of its thread.
   */
  async handleToolCall(params: ToolCallParams) {
    try {
      return await this.inThreadOrganization(() =>
        runInNamedOrganization(
          {
            canSwitchOrganizations: this.requestCanSwitchOrganizations,
            client: this.clientService,
            logger: this.logger,
          },
          params,
          (args) => this.runToolCall({ ...params, arguments: args }),
        ),
      );
    } catch (error: unknown) {
      this.logger.warn('MCP tool call stopped before its thread was opened');
      return mcpToolFailureResult(error);
    }
  }

  /** A connection that covers several organizations names one on each call. */
  private inThreadOrganization<T>(work: () => Promise<T>): Promise<T> {
    return runInLocalTurnOrganization(
      this.clientService,
      this.requestCanSwitchOrganizations ? undefined : this.localTurn,
      work,
    );
  }

  private resolveAuthorizedCall(name: string, args: Record<string, unknown>) {
    const canonicalTool = getToolByName(name);
    if (!canonicalTool?.surfaces.mcp) {
      // A tool that exists but is not offered over MCP gets the same answer as
      // one that does not exist, so the reply never reveals a hidden tool.
      throw new McpToolInputError(
        `Unknown tool: ${name}. Call find_tools to list the tools this connection offers.`,
        'name',
      );
    }

    if (canonicalTool.requiredRole) {
      McpAuthGuard.checkToolRole(this.requestRole, canonicalTool.requiredRole);
    }

    return resolveAuthorizedMcpCatalogCall(
      name,
      args,
      this.requestRole,
      this.requestAccessMode,
    );
  }

  private async runToolCall(params: ToolCallParams) {
    // Creating a brand from a URL is admin work that runs an agent tool, so it
    // is routed before the merged tool is resolved.
    let { args, name } = routeBrandCreationCall(params);

    this.logger.debug(
      `Handling tool call: ${name}`,
      describeToolArguments(args),
    );

    try {
      if (!isToolAllowedInMcpAccessMode(this.requestAccessMode, name)) {
        return mcpToolErrorResult({
          code: 'unavailable_in_connector',
          message: unavailableInConnectorMessage(this.requestAccessMode, name),
        });
      }
      const catalogCall = this.resolveAuthorizedCall(name, args);
      if (catalogCall) {
        name = catalogCall.executionName;
        args = catalogCall.arguments;
      }

      if (this.permissions) {
        const denial = permissionDenial(name, this.permissions);
        if (denial) return mcpToolErrorResult(denial);
      }
      await assertCatalogWorkflow(this.clientService, name, args ?? {});
      // The resolver runs the deferred action; it must not be gated as a write.
      if (name === 'resolve_approval') {
        return await this.approvals.resolve(args ?? {});
      }
      if (name === 'answer_approval') {
        return await this.approvals.answerFromCard(args ?? {});
      }

      // A generation or draft names its brand before any approval or charge.
      const brandGate = await resolveMcpBrandGate(
        this.clientService,
        name,
        args,
      );
      if (brandGate.result) return brandGate.result;
      args = brandGate.args;

      // The requester answered this call's approval prompt (#9647). Settle it
      // against that approval before the current policy, so a decline holds.
      if (params.approvalAnswer) {
        return await this.approvals.answer(params.approvalAnswer, name, args);
      }

      // Declared approvals and credit spenders wait for confirmation, unless the
      // organization and member both waived a credit spender (mcp-approval-gate.util).
      // A release batch is validated whole first; refused releases are named (#10134).
      const prepared = await prepareToolBatch(this.clientService, name, args);
      if (prepared.kind === 'rejected') return prepared.result;
      args = prepared.args;

      let isConversationConfirmed = false;
      // YouTube: the agent's own `confirmed` flag never counts. The call waits
      // for the member's Approve on the card or prompt of their own client, and
      // runs with the proof of that answer (`McpApprovalRunner.runApproved`).
      const isYoutubeCall =
        requiresMcpAgentConfirmation(name, args) && namesYoutubeTarget(args);
      if (isYoutubeCall) {
        const { confirmed: _confirmed, ...unconfirmedArgs } = args ?? {};
        args = unconfirmedArgs;
      }
      // Scheduling posts shows a review card first where the client draws one
      // (#13003); a client without cards keeps the in-conversation confirmation.
      const isCardReview =
        !isYoutubeCall &&
        isScheduleReviewCall(name, args) &&
        this.approvals.canAnswerInCard();
      // Publishing is confirmed with the person in the conversation, never queued on
      // the web: without `confirmed: true` nothing runs and the agent is told to ask.
      // A brand that requires a person's own approval is the exception: there the
      // flag does not count and the call waits for Approve, as YouTube calls do. It
      // is checked before anything runs, since a refused create leaves a release.
      let isMemberApprovalCall = isYoutubeCall;
      if (!isYoutubeCall && requiresMcpAgentConfirmation(name, args)) {
        const confirmation = await readConversationConfirmation(
          this.preview,
          name,
          args,
          { invalid: prepared.invalid, isCardReview },
        );
        if (confirmation.result) return confirmation.result;
        ({ args, isConversationConfirmed, isMemberApprovalCall } =
          confirmation);
      }
      if (isCardReview && isConversationConfirmed) {
        const card = await this.approvals.supersedeReviewCard(name, args ?? {});
        if (card) return card;
      }

      const publishing = await readMcpPublishApproval(
        this.clientService,
        name,
        args,
      );
      args = publishing.args;
      const undeclared = undeclaredRunRefusal(params.declaredRun, publishing);
      if (undeclared) return undeclared;

      if (
        publishing.isRequired ||
        isMemberApprovalCall ||
        (isCardReview && !isConversationConfirmed) ||
        (await requiresMcpToolApproval(this.clientService, name, args))
      ) {
        const queued = await this.approvals.queue(
          name,
          args ?? {},
          isCardReview && !isMemberApprovalCall,
          prepared.invalid,
        );
        return (
          queued ??
          unconfirmedResult(this.preview, name, args, prepared.invalid)
        );
      }

      return await this.runAllowedTool(name, args ?? {}, {
        invalid: prepared.invalid,
        isConversationConfirmed,
        runnableWorkflows: params.runnableWorkflows,
      });
    } catch (error: unknown) {
      return this.failureResult(name, error);
    }
  }

  /** Runs a call that needs no further approval. */
  private async runAllowedTool(
    name: string,
    toolArgs: Record<string, unknown>,
    { invalid, isConversationConfirmed, runnableWorkflows }: AllowedToolRun,
  ) {
    // The API only learns of the person's yes through this proof: it clears
    // the Policy holds that ask for a review, never a hard rule.
    const run = () =>
      this.executeTool(name, toolArgs, undefined, undefined, runnableWorkflows);
    try {
      const done = isConversationConfirmed
        ? await this.clientService.runConfirmed(run)
        : await run();
      return withOmittedReleases(done, invalid);
    } catch (error: unknown) {
      return await this.approvals.queueMemberApprovalRefusal(
        error,
        name,
        toolArgs,
        invalid,
      );
    }
  }

  private failureResult(name: string, error: unknown) {
    // A failure the classifier names (publishing held, rate limited, bad
    // input) or the API refused with a 4xx is a handled refusal the caller
    // is told about, not a fault.
    if (isMcpToolRefusal(error)) {
      logMcpFailure(
        this.logger,
        'warn',
        `Tool call ${name} was refused`,
        error,
      );
    } else if (error instanceof McpUpstreamError && error.report) {
      // The API client already reported this failure as the fault. Log the
      // tool-level outcome under the same id so the two read as one failure.
      this.logger.warn(`Tool call ${name} failed upstream:`, {
        ...error.report,
        status: error.status,
      });
    } else {
      logMcpFailure(
        this.logger,
        'error',
        `Error handling tool call ${name}`,
        error,
      );
    }
    return mcpToolFailureResult(error);
  }

  static classify(name: string): ExecutorKind {
    if (TOOL_DISCOVERY_TOOL_NAMES.has(name)) return 'tool-discovery';
    if (AGENT_CHAT_TOOL_NAMES.has(name)) return 'agent-chat';
    if (WORKFLOW_CONTROL_TOOL_NAMES.has(name)) return 'workflow-control';
    if (WORKSPACE_APP_TOOL_NAMES.has(name)) return 'workspace-app';
    if (name === 'manage_brand_kit') return 'brand-kit';
    if (name === 'manage_organization_settings') return 'owner-settings';
    if (name === 'manage_brand_settings') return 'brand-settings';
    if (name === 'manage_channel_settings') return 'channel-settings';
    if (name === 'manage_content_agent') return 'content-agent';
    if (WORKFLOW_STATUS_TOOL_NAMES.has(name)) return 'workflow-status';
    if (AGENT_EXECUTOR_TOOL_NAMES.has(name)) return 'agent-executor';
    if (ONBOARDING_TOOL_NAMES.has(name)) return 'onboarding';
    if (CONTENT_TOOL_NAMES.has(name)) return 'content';
    if (ANALYTICS_TOOL_NAMES.has(name)) return 'analytics';
    if (isMetaAdsTool(name)) return 'meta-ads';
    if (isGoogleAdsTool(name)) return 'google-ads';
    if (isTikTokAdsTool(name)) return 'tiktok-ads';
    if (isAdsGatewayTool(name)) return 'ads-gateway';
    if (ACCOUNT_MANAGEMENT_TOOL_NAMES.has(name)) return 'account-management';
    if (SOCIAL_MESSAGES_TOOL_NAMES.has(name)) return 'social-messages';
    if (CLIPPER_PROJECTS_TOOL_NAMES.has(name)) return 'clipper-projects';
    if (STORYBOARD_TOOL_NAMES.has(name)) return 'storyboard-capabilities';
    if (PRESET_TOOL_NAMES.has(name)) return 'presets';
    if (MODELS3D_TOOL_NAMES.has(name)) return 'models3d';
    if (REMIX_TOOL_NAMES.has(name)) return 'remix';
    if (SCHEDULER_TOOL_NAMES.has(name)) return 'scheduler';
    if (SKILLS_PRO_TOOL_NAMES.has(name)) return 'skills-pro';
    if (OPERATOR_TOOL_NAMES.has(name)) return 'operator';
    return 'unknown';
  }

  private async executeTool(
    name: string,
    args: Record<string, unknown>,
    approvedApprovalId?: string,
    schedulerOptions?: SchedulerToolOptions,
    runnableWorkflows?: ReadonlySet<string>,
  ) {
    const result = await this.dispatchTool(
      name,
      args,
      approvedApprovalId,
      schedulerOptions,
      runnableWorkflows,
    );
    const kind = ToolRegistryService.classify(name);
    const finalized = await finalizeMcpToolResult(
      name,
      result,
      kind === 'agent-executor' || kind === 'onboarding',
      this.clientService,
      this.logger,
      args,
    );
    if (name !== 'execute_workflow' && name !== 'get_workflow_run')
      return finalized;
    return withWorkflowReviewResult(
      name,
      finalized,
      this.clientService,
      this.approvals.canAnswerInCard() ? this.cardApprovalProofs : undefined,
    );
  }

  private async dispatchTool(
    name: string,
    args: Record<string, unknown>,
    approvedApprovalId?: string,
    schedulerOptions?: SchedulerToolOptions,
    runnableWorkflows?: ReadonlySet<string>,
  ) {
    switch (ToolRegistryService.classify(name)) {
      case 'tool-discovery':
        return handleToolDiscoveryTool(this, name, args);
      case 'agent-chat':
        return handleAgentChatTool(this.clientService, name, args);
      case 'workflow-control':
        return handleWorkflowControlTool(
          this.clientService,
          name,
          args,
          runnableWorkflows,
        );
      case 'agent-executor': {
        const result = await executeAgentToolCall(
          this.clientService,
          name,
          args,
          approvedApprovalId,
          this.localTurn,
        );
        const refusal = await firstPaymentRefusal(
          result,
          name,
          this.clientService,
          this.logger,
        );
        if (refusal) return refusal;
        return this.toMcpResult(
          await withAccountOrganizations(
            await nameBrands(result, name, this.clientService, this.logger),
            name,
            this.clientService,
            this.logger,
          ),
          name,
          args,
        );
      }
      case 'onboarding': {
        const { agentToolName, parameters, timeoutMs } =
          resolveOnboardBrandCall(args);
        const result = await this.clientService.executeAgentTool(
          agentToolName,
          parameters,
          undefined,
          timeoutMs,
        );
        return this.toMcpResult(
          await withScannedBrandLogo(result, this.clientService, this.logger),
          name,
          args,
        );
      }
      case 'content':
        return handleContentTool(this.clientService, name, args);
      case 'analytics':
        return handleAnalyticsTool(this.clientService, name, args);
      case 'workflow-status':
        return handleWorkflowStatusTool(
          this.clientService,
          name,
          args,
          runnableWorkflows,
        );
      case 'meta-ads':
        return handleMetaAdsTool(this.clientService, name, args);
      case 'google-ads':
        return handleGoogleAdsTool(this.clientService, name, args);
      case 'tiktok-ads':
        return handleTikTokAdsTool(this.clientService, name, args);
      case 'ads-gateway':
        return handleAdsGatewayTool(this.clientService, name, args);
      case 'account-management':
        return handleAccountManagementTool(
          this.clientService,
          name,
          args,
          this.mediaOrigins(),
          this.logger,
        );
      case 'social-messages':
        return handleSocialMessagesTool(this.clientService, name, args);
      case 'clipper-projects':
        return handleClipperProjectsTool(this.clientService, name, args);
      case 'workspace-app':
        return handleWorkspaceAppTool(
          this.clientService.workspaceApp,
          name,
          args,
        );
      case 'brand-kit':
        return handleBrandKitTool(this.clientService.brandKit, args);
      case 'brand-settings':
        return handleBrandSettingsTool(this.clientService.ownerSettings, args);
      case 'content-agent':
        return handleContentAgentTool(this.clientService.ownerSettings, args);
      case 'channel-settings':
        return handleChannelSettingsTool(
          this.clientService.ownerSettings,
          args,
        );
      case 'owner-settings':
        return handleOrganizationSettingsTool(
          this.clientService.ownerSettings,
          args,
        );
      case 'storyboard-capabilities':
        return handleStoryboardTool(this.clientService, name, args);
      case 'presets':
        return handlePresetTool(this.clientService, name, args);
      case 'models3d':
        return handleModels3dTool(this.clientService, name, args);
      case 'remix':
        return handleRemixTool(this.clientService, name, args);
      case 'scheduler':
        return handleSchedulerTool(
          this.clientService,
          name,
          args,
          approvedApprovalId,
          schedulerOptions,
        );
      case 'skills-pro':
        return handleSkillsProTool(this.clientService, name, args);
      case 'operator':
        return handleOperatorTool(this.clientService.operator, name, args);
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  /**
   * Approve or decline a previously-queued write. On approval, the original tool
   * is executed (bypassing the approval gate) and its result is persisted on the
   * approval record. Approval itself only happens in the Genfeed review inbox:
   * `approve` here redeems an approval a person already granted there, so no
   * agent can approve its own queued write.
   */
  private approvalRunner?: McpApprovalRunner;

  /** Created on first use: es2022 field initialisers run before parameter properties. */
  private get approvals(): McpApprovalRunner {
    this.approvalRunner ??= new McpApprovalRunner({
      cardApprovalProofs: this.cardApprovalProofs,
      cardDirectAnswers: this.cardDirectAnswers,
      client: this.clientService,
      executeTool: (name, args, approvalId, options) =>
        this.executeTool(name, args, approvalId, options),
      isAgentExecutor: (name) =>
        ToolRegistryService.classify(name) === 'agent-executor',
      listsTool: (name) =>
        this.getTools().some((candidate) => candidate.name === name),
      logger: this.logger,
    });
    return this.approvalRunner;
  }

  private mediaOrigins(): string[] {
    return [
      this.configService?.get('GENFEEDAI_CDN_URL') || 'https://cdn.genfeed.ai',
    ];
  }

  private toMcpResult(
    result: AgentToolResult,
    name: string,
    args: Record<string, unknown>,
  ) {
    if (!result.success) {
      const gated = toMcpToolErrorResult(
        result.error ?? 'Tool execution failed',
      );
      if (gated) return gated;
      return {
        content: [
          {
            text: `Error: ${result.error ?? 'Tool execution failed'}`,
            type: 'text',
          },
        ],
        structuredContent: {
          failure: { ...formatAgentError(result.error), detail: null },
        },
        isError: true,
      };
    }

    const payload = result.data ?? {};
    if (serializeMediaArtifact(payload)) {
      return toNativeMcpMediaResult(
        payload,
        this.mediaOrigins(),
        this.logger,
      ).then((media) => this.stampCreditsDebited(media, result.creditsUsed));
    }
    const response = dataToolResult(payload, {
      actions: result.nextActions,
      input: args,
      name,
    });
    // The same receipts a chat answer cites, so an external client can cite
    // the exact source versions behind each passage.
    if (name === 'search_knowledge')
      Object.assign(response.structuredContent, {
        receipts: readKnowledgeSearchReceipts(payload),
      });
    if (name === 'get_account')
      response.content[0].text = accountToolText(payload, {
        brandsUrl: `${getPublicAppUrl()}${APP_ROUTES.SETTINGS.BRANDS}`,
        appUrl: getPublicAppUrl(),
      });
    return withCardActions(
      this.stampCreditsDebited(response, result.creditsUsed),
      name,
      result.nextActions,
    );
  }

  private stampCreditsDebited<T extends { structuredContent?: object }>(
    response: T,
    creditsUsed: number,
  ): T {
    if (!response.structuredContent) return response;
    return {
      ...response,
      structuredContent: {
        ...response.structuredContent,
        creditsDebited: creditsUsed,
      },
    } as T;
  }

  handleResourceRead(params: ResourceReadParams) {
    return isContentCardsUri(params.uri)
      ? this.readResource(params)
      : this.inThreadOrganization(() => this.readResource(params));
  }

  private async readResource(params: ResourceReadParams) {
    const { uri } = params;

    try {
      if (isContentCardsUri(uri)) {
        return {
          contents: [
            {
              ...cardResource(
                [
                  // Model covers are shared assets with one address everywhere.
                  CDN_BASE_URL,
                  this.configService?.get('GENFEEDAI_CDN_URL') || '',
                  this.configService?.get(
                    'GENFEEDAI_MICROSERVICES_FILES_URL',
                  ) || '',
                ],
                `${new URL(DM_SANS_FONT_RESOURCE_PATH, getPublicMcpUrl()).href}?v=${MCP_CARD_RESOURCE_HASH}`,
                // The card POSTs its answer to this server (#13248).
                isCardDirectAnswerEnabled(this.configService)
                  ? [new URL(getPublicMcpUrl()).origin]
                  : [],
              ),
              uri,
            },
          ],
        };
      }

      if (isBrandContextUri(uri)) {
        return await readBrandContextResource(uri, {
          executeTool: (toolName, parameters, context) =>
            this.clientService.executeAgentTool(toolName, parameters, context),
          isToolAllowed: (toolName) =>
            isToolAllowedInMcpAccessMode(
              this.requestAccessMode,
              toolName,
              'agent',
            ),
          listBrands: () => listCallerBrands(this.clientService),
        });
      }

      switch (uri) {
        case McpResourceUri.AGENT_GUIDE:
          if (this.requestAccessMode === 'admin') {
            return markdownResource(
              uri,
              `# Genfeed admin\nThis connection lists only the admin-only tools, for organization owners and admins. Content, brand and generation tools are on the standard connection.`,
            );
          }
          return this.requestAccessMode === 'claude'
            ? markdownResource(
                uri,
                `# Genfeed for Claude\nManage brands, drafts, scheduling and analytics with existing assets. This connector does not generate images, video or audio, and cannot run workflows, batches, remix or approval redemption.`,
              )
            : agentGuideResource(uri);

        case McpResourceUri.VIDEO_ANALYTICS:
          return jsonResource(
            uri,
            await this.clientService.listVideoPerformance(),
          );

        case McpResourceUri.ORGANIZATION_ANALYTICS: {
          const overview = await this.clientService.executeAgentTool(
            'get_analytics',
            {},
          );
          if (!overview.success) {
            throw new Error(
              overview.error || 'Organization analytics are unavailable.',
            );
          }
          return jsonResource(uri, overview.data);
        }

        default:
          throw new Error(`Unknown resource: ${uri}`);
      }
    } catch (error: unknown) {
      logMcpFailure(this.logger, 'error', 'Error reading a resource', error);
      throw error;
    }
  }
}
