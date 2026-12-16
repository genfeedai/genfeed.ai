import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { mergeRequestedSkillSlugs } from '@api/collections/skills/utils/requested-skill-slugs.util';
import { VisualProjectsService } from '@api/collections/visual-projects/services/visual-projects.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import {
  type ApiKeyPublishingContext,
  assertApiKeyAgentPublishingScope as assertScope,
} from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import type { ApprovedGenerationQuoteConstraint } from '@api/helpers/utils/credits/generation-credit-cost.util';
import {
  AgentScopeContextService,
  resolveNestedActionOrigin,
  runWithActionOrigin,
} from '@api/index';
import { AGENT_CREDIT_COSTS } from '@api/services/agent-orchestrator/constants/agent-credit-costs.constant';
import type {
  AgentGenerationMode,
  AgentGenerationSettings,
  AgentRunBriefTargets,
} from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { AgentAdsResearchToolHandler } from '@api/services/agent-orchestrator/tools/agent-ads-research-tool-handler.service';
import { AgentAnalyticsToolHandler } from '@api/services/agent-orchestrator/tools/agent-analytics-tool-handler.service';
import { AgentAvatarTwinToolHandler } from '@api/services/agent-orchestrator/tools/agent-avatar-twin-tool-handler.service';
import { AgentBrandContentToolHandler } from '@api/services/agent-orchestrator/tools/agent-brand-content-tool-handler.service';
import { AgentBrandContextToolHandler } from '@api/services/agent-orchestrator/tools/agent-brand-context-tool-handler.service';
import { AgentBrandInterviewToolHandler } from '@api/services/agent-orchestrator/tools/agent-brand-interview-tool-handler.service';
import { applyAgentBriefTargets } from '@api/services/agent-orchestrator/tools/agent-brief-targets.util';
import { AgentBriefToolHandler } from '@api/services/agent-orchestrator/tools/agent-brief-tool-handler.service';
import { AgentCampaignToolHandler } from '@api/services/agent-orchestrator/tools/agent-campaign-tool-handler.service';
import { AgentClipperToolHandler } from '@api/services/agent-orchestrator/tools/agent-clipper-tool-handler.service';
import { AgentConnectionToolHandler } from '@api/services/agent-orchestrator/tools/agent-connection-tool-handler.service';
import { AgentDashboardToolHandler } from '@api/services/agent-orchestrator/tools/agent-dashboard-tool-handler.service';
import { AgentEditorToolHandler } from '@api/services/agent-orchestrator/tools/agent-editor-tool-handler.service';
import { AgentGenerationOptionsToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-options-tool-handler.service';
import { AgentGenerationSettingsToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-settings-tool-handler.service';
import { AgentInstagramInspirationToolHandler } from '@api/services/agent-orchestrator/tools/agent-instagram-inspiration-tool-handler.service';
import { AgentKnowledgeToolHandler } from '@api/services/agent-orchestrator/tools/agent-knowledge-tool-handler.service';
import {
  AgentLibraryToolHandler,
  isAgentLibraryTool,
} from '@api/services/agent-orchestrator/tools/agent-library-tool-handler.service';
import { AgentLivestreamToolHandler } from '@api/services/agent-orchestrator/tools/agent-livestream-tool-handler.service';
import { AgentMediaGenerationToolHandler } from '@api/services/agent-orchestrator/tools/agent-media-generation-tool-handler.service';
import { AgentMemoryGoalsToolHandler } from '@api/services/agent-orchestrator/tools/agent-memory-goals-tool-handler.service';
import { AgentNewsToolHandler } from '@api/services/agent-orchestrator/tools/agent-news-tool-handler.service';
import {
  AgentNewsletterToolHandler,
  isAgentNewsletterTool,
} from '@api/services/agent-orchestrator/tools/agent-newsletter-tool-handler.service';
import { AgentOnboardingBrandSetupToolHandler } from '@api/services/agent-orchestrator/tools/agent-onboarding-brand-setup-tool-handler.service';
import { AgentOnboardingToolHandler } from '@api/services/agent-orchestrator/tools/agent-onboarding-tool-handler.service';
import { AgentPrepBriefToolHandler } from '@api/services/agent-orchestrator/tools/agent-prep-brief-tool-handler.service';
import { AgentPrepareToolHandler } from '@api/services/agent-orchestrator/tools/agent-prepare-tool-handler.service';
import { AgentProactiveToolHandler } from '@api/services/agent-orchestrator/tools/agent-proactive-tool-handler.service';
import { AgentPublishToolHandler } from '@api/services/agent-orchestrator/tools/agent-publish-tool-handler.service';
import { AgentQualityToolHandler } from '@api/services/agent-orchestrator/tools/agent-quality-tool-handler.service';
import { AgentReviewToolHandler } from '@api/services/agent-orchestrator/tools/agent-review-tool-handler.service';
import { AgentRouteRewriteService } from '@api/services/agent-orchestrator/tools/agent-route-rewrite.service';
import { AgentSpawnToolHandler } from '@api/services/agent-orchestrator/tools/agent-spawn-tool-handler.service';
import {
  AgentStoryboardToolHandler,
  isAgentStoryboardTool,
} from '@api/services/agent-orchestrator/tools/agent-storyboard-tool-handler.service';
import { AgentThreadToolHandler } from '@api/services/agent-orchestrator/tools/agent-thread-tool-handler.service';
import { moveUndeclaredBrandArgument } from '@api/services/agent-orchestrator/tools/agent-tool-brand-argument.util';
import { AgentToolCatalogHandler } from '@api/services/agent-orchestrator/tools/agent-tool-catalog-handler.service';
import { dispatchRegisteredAgentTool } from '@api/services/agent-orchestrator/tools/agent-tool-dispatch.routes';
import {
  describeToolFailure,
  describeToolFailureForLog,
  isDeliberateToolRejection,
} from '@api/services/agent-orchestrator/tools/agent-tool-failure.util';
import { isMemberConfirmedInThread } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-approval.util';
import { AgentToolMutationAuthorizationService } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-authorization.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  AGENT_TOOL_WORKFLOW_DEFINITIONS,
  findAgentToolWorkflowDefinition,
} from '@api/services/agent-orchestrator/tools/agent-tool-workflow-definition';
import { AgentTransferToolHandler } from '@api/services/agent-orchestrator/tools/agent-transfer-tool-handler.service';
import { AgentTrendsToolHandler } from '@api/services/agent-orchestrator/tools/agent-trends-tool-handler.service';
import { AgentVoiceToolHandler } from '@api/services/agent-orchestrator/tools/agent-voice-tool-handler.service';
import { AgentWorkObjectService } from '@api/services/agent-orchestrator/tools/agent-work-object.service';
import { AgentWorkflowToolHandler } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-handler.service';
import { AgentWorkspaceToolHandler } from '@api/services/agent-orchestrator/tools/agent-workspace-tool-handler.service';
import { AgentXActionsToolHandler } from '@api/services/agent-orchestrator/tools/agent-x-actions-tool-handler.service';
import {
  assertKnowledgeWorkflowScopeParameters,
  assertKnowledgeWorkflowSuccess,
  attachKnowledgeWorkflowProvenance,
  isKnowledgeWorkflowAction,
  shouldUseKnowledgeWorkflowEntry,
  toWorkflowToolExecutionContext,
} from '@api/services/agent-orchestrator/tools/knowledge-workflow-execution.util';
import {
  buildUnresolvedBriefMessage,
  findUnresolvedBrief,
} from '@api/services/agent-orchestrator/utils/agent-generation-brief.util';
import {
  type AgentInitiatingPrincipal,
  apiKeyContextFromPrincipal,
  projectAgentInitiatingPrincipal,
} from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import { motionProjectCard } from '@api/services/agent-orchestrator/utils/motion-project-card.util';
import type {
  AgentThreadModeValue,
  CuratedActionName,
} from '@genfeedai/actions';
import {
  getMediaTransformOperation,
  getToolByName,
  getToolsForSurface,
  getVisualMediaGenerationType,
  isFreeMediaTransformOperation,
  VISUAL_CODE_ACTION_ALIASES,
} from '@genfeedai/actions';
import {
  ActionOrigin,
  type RouterPriority,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type {
  AgentToolResult,
  KnowledgeSelection,
  ValidatedAgentScope,
} from '@genfeedai/contracts/interfaces';
import {
  type GenerationEntry,
  parseGenerationEntry,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';

import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Inject,
  Injectable,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { toPlainJson } from '@serializers/helpers/plain-json.helper';

const UNQUOTED_PAID_AGENT_TOOLS = new Set<string>([
  'generate',
  'generate_as_identity',
  'transform_media',
  'generate_ad_pack',
  'enhance_prompt',
  'execute_workflow',
]);

export function agentToolCreditEstimate(
  toolName: string,
  parameters: Record<string, unknown>,
): number | undefined {
  // Batch preparation enforces its authoritative quote against the remaining cap before reserving credits.
  if (toolName === 'generate_turbo_content') return 0;
  // Merging clips runs on the local files queue, and a digital twin trains in
  // the organization's own HeyGen account: neither is charged.
  if (
    isFreeMediaTransformOperation(
      getMediaTransformOperation(toolName, parameters),
    )
  )
    return 0;
  if (UNQUOTED_PAID_AGENT_TOOLS.has(toolName)) return undefined;
  if (
    toolName === 'generate_content' &&
    (parameters.longForm === true ||
      ['article', 'x-article'].includes(
        String(parameters.type ?? parameters.contentType ?? '')
          .trim()
          .toLowerCase(),
      ))
  )
    return undefined;
  return AGENT_CREDIT_COSTS[toolName];
}

export interface ToolExecutionContext {
  /** Transient server-only constraint retrieved from a matched claimed approval. */
  approvedGenerationQuote?: ApprovedGenerationQuoteConstraint;
  generationEntry?: GenerationEntry;
  /** A proactive run's configured platforms and topics. */
  agentBrief?: AgentRunBriefTargets;
  isProactive?: boolean;
  /** Transient constraint issued by mutation authorization; stripped from incoming contexts. */
  proactiveTextDraftOnly?: true;
  creditBudget?: number;
  apiKeyContext?: ApiKeyPublishingContext;
  /**
   * The authenticated principal a schedule saved by this tool call is bound to.
   * Captured where the request is authenticated; never derived from a workflow
   * or brand owner. Absent for system turns.
   */
  initiatingPrincipal?: AgentInitiatingPrincipal;
  /**
   * Transient server-only schedule authority that is not this turn's own user;
   * stripped from incoming contexts. Set by the executor to the approving
   * member when a reviewer redeems an approval (the tool then runs as the
   * requester), and by the workflow tool handler to a strategy's live-refreshed
   * actor. It takes precedence over `initiatingPrincipal` when a schedule is saved.
   */
  scheduleAuthorityPrincipal?: AgentInitiatingPrincipal;
  /** URLs of user-attached images from the chat message */
  attachmentUrls?: string[];
  userId: string;
  organizationId: string;
  threadId?: string;
  /**
   * #4672 per-thread agent mode ('auto' | 'manual' | 'plan'). When omitted,
   * `AgentToolMutationAuthorizationService.authorize` resolves it from the
   * thread record; a threadless execution (CLI, recurring task, batch) falls
   * back to Manual — the fail-safe, always-confirming default.
   */
  agentMode?: AgentThreadModeValue;
  /** Router request vocabulary — map the persisted setting with `toRouterPriority`. */
  generationPriority?: RouterPriority;
  generationMode?: AgentGenerationMode;
  generationSettings?: AgentGenerationSettings;
  /** Explicit Knowledge selection chosen for this turn. */
  knowledgeSelection?: KnowledgeSelection;
  requestedSkillSlugs?: string[];
  qualityTier?: 'budget' | 'balanced' | 'high_quality';
  thinkingModel?: string;
  generationModelOverride?: string | null;
  reviewModelOverride?: string | null;
  autonomyMode?: string;
  creditGovernance?: {
    useOrganizationPool?: boolean;
    brandDailyCreditCap?: number | null;
    agentDailyCreditCap?: number | null;
  };
  brandId?: string;
  /** Internal Knowledge workflow entry: exclude personal rows. Never from HTTP. */
  isWorkflowScoped?: boolean;
  /** BullMQ scheduled-fire job id, used as the Knowledge refresh tick key. */
  scheduledFireJobId?: string;
  platform?: string;
  /** Owning workflow execution id, used for content attribution */
  runId?: string;
  /** Durable identity of the confirmed conversation action. */
  sourceActionId?: string;
  /** Agent strategy ID for content attribution */
  strategyId?: string;
  /** Keep batch generation attached to the current live run and stream item previews */
  streamTurboRunToUser?: boolean;
  /** Server-validated immutable organization + mutable brand/version scope. */
  validatedScope?: ValidatedAgentScope;
  /** Server-only proof that this execution came from a confirmed thread UI action. */
  confirmationOrigin?: 'thread-ui-action';
  /**
   * Whether this invoking host can persist and resume an approval.
   * Web agent turns are true; CLI and bare HTTP execute are false.
   * An unspecified host cannot authorize mutations.
   */
  hostSupportsApproval?: boolean;
  /** Already-claimed MCP/tool approval that authorizes this exact logical write. */
  approvedApprovalId?: string;
  /**
   * The user's current message asked to see the cost first or not to generate
   * yet. A credit-spending call then returns its approval card in every mode,
   * so a plain-language hold is not overridden by the model. Set by the tool
   * round from the operator message, never read from a request.
   */
  isGenerationReviewRequested?: boolean;
  /** Server-derived reviewer authority, restricted to threadless approval redemption. */
  approvalReviewerAuthorized?: boolean;
}

const BRANDLESS_AGENT_TOOLS = new Set<CuratedActionName>([
  'get_generation_options',
  'set_generation_settings',
  'analyze_performance',
  'check_goal_progress',
  'check_onboarding_status',
  'connect_social_account',
  'create_brand',
  'create_brand_from_url',
  'get_brand_scan_status',
  'get_ad_research_detail',
  'get_analytics',
  'get_approval_summary',
  'get_stalled_items',
  'get_connection_status',
  'get_account',
  'get_dashboard_layout',
  'get_top_ingredients',
  'get_news',
  'get_trends',
  'get_what_worked',
  'get_workflow_inputs',
  'get_workflow_run',
  'inspect_workflow',
  'get_ads_research',
  'get_agent_conversations',
  'get_brands',
  'get_posts',
  'get_assets',
  'get_genfeed_tools',
  'get_outlier_posts',
  'request_media_upload',
  'complete_media_upload',
  'get_review_queue',
  'get_system_workflow_catalog',
  'get_workflow_runs',
  'get_workflows',
  'render_dashboard',
  'request_input',
  'present_work_object',
  'propose_brief',
  'show_versions',
  'update_task_list',
  'ingest_source_media',
  'initiate_oauth_connect',
  'resolve_handle',
  'suggest_next_steps',
  'transfer_agent_conversation',
]);

/**
 * Whether a call needs an explicit thread brand. Image and video generation
 * resolve a brand themselves; voice and music need one. Merging clips is
 * brand-agnostic: the clips are scoped by organization. A digital twin lives
 * in the organization's own HeyGen account, not in a brand.
 */
function isBrandRequiredTool(
  toolName: CuratedActionName,
  parameters: Record<string, unknown>,
): boolean {
  return (
    !BRANDLESS_AGENT_TOOLS.has(toolName) &&
    !getVisualMediaGenerationType(toolName, parameters) &&
    !isFreeMediaTransformOperation(
      getMediaTransformOperation(toolName, parameters),
    )
  );
}

/**
 * Thin agent tool router. Tool families live in dedicated handlers (#519).
 */
@Traced()
@Injectable()
export class AgentToolExecutorService implements OnModuleInit {
  private readonly constructorName = String(this.constructor.name);

  @Inject(VisualProjectsService)
  private readonly visualProjects!: VisualProjectsService;

  @Inject(AgentWorkObjectService)
  private readonly workObjects!: AgentWorkObjectService;

  @Inject(AgentGenerationOptionsToolHandler)
  private readonly generationOptionsHandler!: AgentGenerationOptionsToolHandler;

  @Inject(AgentGenerationSettingsToolHandler)
  private readonly generationSettingsHandler!: AgentGenerationSettingsToolHandler;

  @Inject(AgentVoiceToolHandler)
  private readonly voiceHandler!: AgentVoiceToolHandler;

  @Inject(AgentAvatarTwinToolHandler)
  private readonly avatarTwinHandler!: AgentAvatarTwinToolHandler;

  @Inject(AgentThreadToolHandler)
  private readonly threadHandler!: AgentThreadToolHandler;

  @Inject(AgentBrandContextToolHandler)
  private readonly brandContextHandler!: AgentBrandContextToolHandler;

  @Inject(AgentNewsToolHandler)
  private readonly newsHandler!: AgentNewsToolHandler;

  @Inject(AgentBriefToolHandler)
  private readonly briefHandler!: AgentBriefToolHandler;

  @Inject(AgentPrepBriefToolHandler)
  private readonly prepBriefHandler!: AgentPrepBriefToolHandler;

  @Inject(AgentClipperToolHandler)
  private readonly clipperHandler!: AgentClipperToolHandler;

  @Inject(AgentEditorToolHandler)
  private readonly editorHandler!: AgentEditorToolHandler;

  @Inject(AgentOnboardingBrandSetupToolHandler)
  private readonly onboardingBrandSetupHandler!: AgentOnboardingBrandSetupToolHandler;

  @Inject(BrandAccessService)
  private readonly brandAccessService!: BrandAccessService;

  @Inject(AgentStoryboardToolHandler)
  private readonly storyboardHandler!: AgentStoryboardToolHandler;

  @Inject(AgentLibraryToolHandler)
  private readonly libraryHandler!: AgentLibraryToolHandler;

  @Inject(AgentNewsletterToolHandler)
  private readonly newsletterHandler!: AgentNewsletterToolHandler;

  constructor(
    private readonly loggerService: LoggerService,
    private readonly routeRewriteService: AgentRouteRewriteService,
    private readonly memoryGoalsHandler: AgentMemoryGoalsToolHandler,
    private readonly dashboardHandler: AgentDashboardToolHandler,
    private readonly publishHandler: AgentPublishToolHandler,
    private readonly campaignHandler: AgentCampaignToolHandler,
    private readonly livestreamHandler: AgentLivestreamToolHandler,
    private readonly instagramInspirationHandler: AgentInstagramInspirationToolHandler,
    private readonly xActionsHandler: AgentXActionsToolHandler,
    private readonly brandInterviewHandler: AgentBrandInterviewToolHandler,
    private readonly workspaceHandler: AgentWorkspaceToolHandler,
    private readonly connectionHandler: AgentConnectionToolHandler,
    private readonly trendsHandler: AgentTrendsToolHandler,
    private readonly proactiveHandler: AgentProactiveToolHandler,
    private readonly qualityHandler: AgentQualityToolHandler,
    private readonly reviewHandler: AgentReviewToolHandler,
    private readonly adsResearchHandler: AgentAdsResearchToolHandler,
    private readonly onboardingHandler: AgentOnboardingToolHandler,
    private readonly analyticsHandler: AgentAnalyticsToolHandler,
    private readonly workflowHandler: AgentWorkflowToolHandler,
    private readonly mediaGenerationHandler: AgentMediaGenerationToolHandler,
    private readonly catalogHandler: AgentToolCatalogHandler,
    private readonly brandContentHandler: AgentBrandContentToolHandler,
    private readonly prepareHandler: AgentPrepareToolHandler,
    private readonly spawnHandler: AgentSpawnToolHandler,
    private readonly knowledgeHandler: AgentKnowledgeToolHandler,
    private readonly mutationAuthorizationService: AgentToolMutationAuthorizationService,
    @Optional()
    private readonly agentScopeContextService?: AgentScopeContextService,
    @Optional()
    private readonly transferHandler?: AgentTransferToolHandler,
    @Optional()
    private readonly systemWorkflowRunner?: SystemWorkflowRunnerService,
  ) {}

  onModuleInit(): void {
    const runner = this.requireWorkflowRunner();
    for (const toolName of getToolsForSurface('agent').map(
      (tool) => tool.name,
    )) {
      if (Object.hasOwn(VISUAL_CODE_ACTION_ALIASES, toolName)) continue;
      const definition = getToolByName(toolName);
      if (
        !definition ||
        (!definition.surfaces.agent && !definition.surfaces.mcp)
      ) {
        continue;
      }
      runner.registerAction(
        toolName,
        async ({
          context: workflowContext,
          input,
          provenance,
          runtimeContext,
        }) => {
          const liveContext =
            runtimeContext &&
            typeof runtimeContext === 'object' &&
            !Array.isArray(runtimeContext)
              ? (runtimeContext as ToolExecutionContext)
              : undefined;
          const useKnowledgeWorkflowEntry = shouldUseKnowledgeWorkflowEntry({
            hasAgentRuntimeContext: Boolean(liveContext),
            isCustomerWorkflow: workflowContext.isCustomerWorkflow,
          });

          if (useKnowledgeWorkflowEntry) {
            if (!isKnowledgeWorkflowAction(toolName)) {
              throw new Error(
                `Agent tool ${toolName} requires its authenticated runtime context`,
              );
            }
            assertKnowledgeWorkflowScopeParameters(input, workflowContext);
            const scopedContext =
              toWorkflowToolExecutionContext(workflowContext);
            const result = await this.executeToolWithActionOrigin(
              toolName,
              input,
              scopedContext,
            );
            const nodeId = provenance.nodeId;
            if (!nodeId) {
              throw new Error('Knowledge workflow nodes require a node id');
            }
            return assertKnowledgeWorkflowSuccess(
              attachKnowledgeWorkflowProvenance(
                result,
                workflowContext,
                nodeId,
              ),
              toolName,
            );
          }

          if (!liveContext) {
            throw new Error(
              `Agent tool ${toolName} requires its authenticated runtime context`,
            );
          }
          const result = await this.executeToolWithActionOrigin(
            toolName,
            input,
            {
              ...liveContext,
              organizationId: workflowContext.organizationId,
              userId: workflowContext.userId,
            },
          );
          // A fail-closed tool result is a completed action that returned a
          // remediation envelope — the workflow node keeps its `data` and
          // `nextActions` instead of collapsing them into a thrown message.
          return result;
        },
      );
    }
    for (const definition of AGENT_TOOL_WORKFLOW_DEFINITIONS) {
      runner.registerWorkflow(definition);
    }
  }

  async executeTool(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (
      getVisualMediaGenerationType(toolName, parameters) ||
      ['enhance_prompt', 'prepare_generation'].includes(toolName)
    ) {
      const requestedSkillSlugs = mergeRequestedSkillSlugs(
        context.requestedSkillSlugs,
        parameters.requestedSkillSlugs,
      );
      parameters = { ...parameters };
      if (requestedSkillSlugs)
        parameters.requestedSkillSlugs = requestedSkillSlugs;
      else delete parameters.requestedSkillSlugs;
    }
    if (context.isProactive && context.agentBrief) {
      const targeted = applyAgentBriefTargets(
        toolName,
        parameters,
        context.agentBrief,
      );
      if ('refusal' in targeted) return targeted.refusal;
      parameters = targeted.parameters;
    }
    if (context.creditBudget !== undefined) {
      const estimate = agentToolCreditEstimate(toolName, parameters);
      if (
        !Number.isFinite(context.creditBudget) ||
        context.creditBudget <= 0 ||
        estimate === undefined ||
        !Number.isFinite(estimate) ||
        estimate < 0 ||
        estimate > context.creditBudget
      ) {
        return {
          success: false,
          creditsUsed: 0,
          error:
            'Agent credit budget exhausted or paid-operation quote unavailable',
        };
      }
    }
    assertScope(context.apiKeyContext ?? {}, toolName, parameters);
    ({ context, parameters } = moveUndeclaredBrandArgument(toolName, {
      context,
      parameters,
    }));
    try {
      // The runner persists an execution before dispatching its tool node.
      // Reject inaccessible brands before that write, then recheck at dispatch.
      await this.assertToolBrandScope(toolName, parameters, context);
      return await runWithActionOrigin(
        {
          ...resolveNestedActionOrigin(ActionOrigin.AGENT),
          ...(isMemberConfirmedInThread(context)
            ? { isMemberConfirmedInThread: true }
            : {}),
          ...(parseGenerationEntry(context.generationEntry)
            ? { generationEntry: parseGenerationEntry(context.generationEntry) }
            : {}),
        },
        async () => {
          const definition = findAgentToolWorkflowDefinition(toolName);
          const { result } =
            await this.requireWorkflowRunner().runWorkflow<AgentToolResult>({
              actionType: toolName,
              canonicalId: definition.canonicalId,
              inputValues: {
                parameters,
              },
              metadata: {
                brandId: context.brandId,
                origin: 'agent',
                threadId: context.threadId,
              },
              organizationId: context.organizationId,
              runtimeContext: context,
              source: 'AgentToolExecutorService.executeTool',
              trigger: WorkflowExecutionTrigger.API,
              userId: context.userId,
            });
          return result;
        },
      );
    } catch (error: unknown) {
      this.logToolFailure(
        error,
        `Tool ${toolName} workflow failed: ${describeToolFailureForLog(error)}`,
      );
      return {
        creditsUsed: 0,
        error: describeToolFailure(error),
        success: false,
      };
    }
  }

  /**
   * Plan threads settle the brief while planning. Auto and Manual threads must
   * ask before a chat-driven video, image or post, so the call fails until the
   * gated fields (format and length, format, platform) are settled. Manual still
   * confirms the spend afterwards.
   */
  private async assertBriefAsked(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<void> {
    const unresolved = findUnresolvedBrief(toolName, parameters, context);
    if (!unresolved) return;
    const agentMode =
      await this.mutationAuthorizationService.resolveAgentModeForContext(
        context,
      );
    if (agentMode === 'auto' || agentMode === 'manual') {
      throw new BadRequestException(buildUnresolvedBriefMessage(unresolved));
    }
  }

  private requireWorkflowRunner(): SystemWorkflowRunnerService {
    if (!this.systemWorkflowRunner) {
      throw new Error('Workflow action runner is unavailable');
    }
    return this.systemWorkflowRunner;
  }

  private async executeToolWithActionOrigin(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    context = { ...context };
    if (!context.apiKeyContext && context.initiatingPrincipal?.isApiKey) {
      context.apiKeyContext = apiKeyContextFromPrincipal(
        context.initiatingPrincipal,
      );
    }
    delete context.proactiveTextDraftOnly;
    delete context.approvedGenerationQuote;
    delete context.scheduleAuthorityPrincipal;
    const startTime = Date.now();
    let executionApprovalId: string | undefined;
    let executionResult: AgentToolResult;
    let executionFailed = false;
    try {
      if (context.threadId) {
        if (!context.validatedScope || !this.agentScopeContextService) {
          throw new Error(
            'Validated agent scope is required for thread tool execution.',
          );
        }

        await this.agentScopeContextService.assertConsequentialBoundary(
          context.validatedScope,
          'tool',
        );
      }

      await this.assertToolBrandScope(toolName, parameters, context);
      await this.workObjects.assertReady(context, toolName);
      await this.assertBriefAsked(toolName, parameters, context);
      const policyResult = await this.mutationAuthorizationService.authorize(
        toolName,
        parameters,
        context,
        {
          dispatchPreview: (previewToolName, previewParams, previewContext) =>
            this.dispatchRegisteredTool(
              previewToolName,
              previewParams,
              previewContext,
            ),
          prepareHandler: this.prepareHandler,
          publishHandler: this.publishHandler,
          routeRewriteService: this.routeRewriteService,
        },
      );
      if (policyResult.kind === 'return') {
        return toPlainJson(policyResult.result);
      }
      executionApprovalId = policyResult.approvalId;
      if (toolName === 'capture_memory') {
        // Discard the incoming candidate id after authorization. Only its matched
        // successful claim may reach the capture handler as approval authority.
        const {
          approvedApprovalId: _candidateApprovalId,
          ...authorizedContext
        } = context;
        context = {
          ...authorizedContext,
          ...(policyResult.approvalId
            ? { approvedApprovalId: policyResult.approvalId }
            : {}),
        };
      }
      if (policyResult.approvedGenerationQuote === null) {
        throw new Error(
          'The approved generation has no verified quote. Request fresh consent.',
        );
      }
      if (policyResult.approvedGenerationQuote) {
        context = {
          ...context,
          approvedGenerationQuote: policyResult.approvedGenerationQuote,
        };
      }
      if (policyResult.executeAsUserId) {
        // The approving member authorized this exact action, so a schedule it
        // saves is bound to them (only when they were verified as an active
        // member and the captured principal is theirs), never to the requester
        // whose id is only recorded on the approval.
        const approver = policyResult.approvedByUserId
          ? projectAgentInitiatingPrincipal(context.initiatingPrincipal, {
              organizationId: context.organizationId,
              userId: policyResult.approvedByUserId,
            })
          : undefined;
        // The captured principal describes the reviewer, not the requester the
        // tool now runs as, so it must not outlive the swap.
        const { initiatingPrincipal: _reviewerPrincipal, ...requesterContext } =
          context;
        context = {
          ...requesterContext,
          ...(approver ? { scheduleAuthorityPrincipal: approver } : {}),
          userId: policyResult.executeAsUserId,
        };
      }
      if (policyResult.constraint) {
        if (toolName !== 'create_post') {
          throw new Error(
            'Draft-only authorization is limited to create_post.',
          );
        }
        context = { ...context, proactiveTextDraftOnly: true };
      }

      const result = await this.dispatchToHandler(
        toolName,
        parameters,
        context,
      );
      const scopedResult = await this.routeRewriteService.scopeToolResultHrefs(
        result,
        context,
      );
      executionResult = scopedResult;
    } catch (error: unknown) {
      executionFailed = true;
      const durationMs = Date.now() - startTime;
      this.logToolFailure(
        error,
        `Tool ${toolName} failed after ${durationMs}ms: ${describeToolFailureForLog(error)}`,
      );

      executionResult = {
        creditsUsed: 0,
        error: describeToolFailure(error),
        success: false,
      };
    }

    // Persist outside the execution catch: a storage failure must never replace
    // a completed action's outcome with a tool failure.
    await this.mutationAuthorizationService.recordApprovedMutationResult(
      executionApprovalId,
      context.organizationId,
      executionResult,
    );
    if (!executionFailed) {
      this.loggerService.log(
        `Tool ${toolName} executed in ${Date.now() - startTime}ms`,
        this.constructorName,
      );
    }
    return toPlainJson(executionResult);
  }

  /** A guard rejection is a handled outcome (warn); anything else is a fault (error, reported). */
  private logToolFailure(error: unknown, message: string): void {
    if (isDeliberateToolRejection(error)) {
      this.loggerService.warn(message, this.constructorName);
      return;
    }
    this.loggerService.error(message, this.constructorName);
  }

  /** Routes a tool to the handler that owns it, else the registered dispatch table. */
  private async dispatchToHandler(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (this.instagramInspirationHandler.handles(toolName)) {
      return this.instagramInspirationHandler.execute(
        toolName,
        parameters,
        context,
      );
    }
    if (this.xActionsHandler.handles(toolName)) {
      return this.xActionsHandler.execute(toolName, parameters, context);
    }
    if (this.threadHandler.handles(toolName)) {
      return this.threadHandler.execute(toolName, parameters, context);
    }
    if (
      [
        'request_input',
        'present_work_object',
        'ingest_source_media',
        'update_task_list',
      ].includes(toolName)
    ) {
      return this.workObjects.execute(toolName, parameters, context);
    }
    if (this.voiceHandler.handlesList(toolName, parameters)) {
      return this.voiceHandler.list(parameters, context);
    }
    if (this.avatarTwinHandler.handlesList(toolName, parameters)) {
      return this.avatarTwinHandler.list(parameters, context);
    }
    if (this.generationSettingsHandler.handles(toolName)) {
      return this.generationSettingsHandler.execute(
        toolName,
        parameters,
        context,
      );
    }
    return this.dispatchRegisteredTool(toolName, parameters, context);
  }

  private async assertToolBrandScope(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<void> {
    const effectiveApiKeyContext =
      context.apiKeyContext ??
      apiKeyContextFromPrincipal(context.initiatingPrincipal);
    const actor = {
      userId: context.userId,
      organizationId: context.organizationId,
      ...effectiveApiKeyContext,
    };
    const parameterBrandId = readOptionalString(parameters.brandId);
    const parameterBrandIds = Array.isArray(parameters.brandIds)
      ? parameters.brandIds.filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0,
        )
      : [];
    const targetBrandIds = new Set(
      [
        context.brandId,
        parameterBrandId,
        readOptionalString(parameters.sourceBrandId),
        readOptionalString(parameters.targetBrandId),
        ...parameterBrandIds,
      ].filter((id): id is string => Boolean(id)),
    );
    if (targetBrandIds.size > 0) {
      for (const brandId of targetBrandIds) {
        await this.brandAccessService.assert(actor, brandId);
      }
    } else if (actor.isApiKey) {
      await this.brandAccessService.resolve(actor);
    }
    const scope = context.validatedScope;
    if (!scope) return;

    // The three refusals below are the model's call to correct (a brand it was
    // not given, a missing brand), so they are 400s: logged as a handled
    // rejection, not reported as a server fault.

    // A newly created brand can be polled without rebinding the current thread.
    // Both the current and requested brands were authorized above.
    if (
      toolName !== 'get_brand_scan_status' &&
      parameterBrandId &&
      parameterBrandId !== scope.brandId
    ) {
      throw new BadRequestException(
        'Tool brand parameters must match the validated thread brand scope.',
      );
    }

    if (context.brandId && context.brandId !== scope.brandId) {
      throw new BadRequestException(
        'Tool execution context disagrees with the validated thread brand scope.',
      );
    }

    if (!scope.brandId && isBrandRequiredTool(toolName, parameters)) {
      throw new BadRequestException(
        `An explicit thread brand context is required for ${toolName}.`,
      );
    }
  }

  private dispatchRegisteredTool(
    toolName: CuratedActionName,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    switch (toolName) {
      case 'get_generation_options':
        return this.generationOptionsHandler.execute(params, ctx);
      default:
        break;
    }
    if (isAgentStoryboardTool(toolName)) {
      return this.storyboardHandler.execute(toolName, params, ctx);
    }

    if (isAgentLibraryTool(toolName)) {
      return this.libraryHandler.execute(toolName, params, ctx);
    }
    if (isAgentNewsletterTool(toolName)) {
      return this.newsletterHandler.execute(toolName, params, ctx);
    }
    return Object.hasOwn(VISUAL_CODE_ACTION_ALIASES, toolName)
      ? this.dispatchVisualCode(toolName, params, ctx)
      : this.dispatch(toolName, params, ctx);
  }

  private async dispatchVisualCode(
    toolName: CuratedActionName,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    switch (toolName) {
      case 'get_visual_code_catalog':
      case 'quote_visual_code_generation':
      case 'generate_visual_code':
      case 'get_visual_code_project':
      case 'revise_visual_code_project':
      case 'export_visual_code_project':
      case 'cancel_visual_code_project':
      case 'retry_visual_code_project': {
        const result = await this.visualProjects.executeAgentAction(
          toolName,
          params,
          ctx,
        );
        const card = motionProjectCard(result.data);
        return card ? { ...result, nextActions: [card] } : result;
      }

      default:
        throw new Error('Unsupported visual-code action');
    }
  }

  private async dispatch(
    toolName: CuratedActionName,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return dispatchRegisteredAgentTool(
      {
        adsResearchHandler: this.adsResearchHandler,
        analyticsHandler: this.analyticsHandler,
        brandContentHandler: this.brandContentHandler,
        brandContextHandler: this.brandContextHandler,
        brandInterviewHandler: this.brandInterviewHandler,
        briefHandler: this.briefHandler,
        campaignHandler: this.campaignHandler,
        catalogHandler: this.catalogHandler,
        clipperHandler: this.clipperHandler,
        connectionHandler: this.connectionHandler,
        dashboardHandler: this.dashboardHandler,
        editorHandler: this.editorHandler,
        knowledgeHandler: this.knowledgeHandler,
        livestreamHandler: this.livestreamHandler,
        mediaGenerationHandler: this.mediaGenerationHandler,
        memoryGoalsHandler: this.memoryGoalsHandler,
        newsHandler: this.newsHandler,
        onboardingBrandSetupHandler: this.onboardingBrandSetupHandler,
        onboardingHandler: this.onboardingHandler,
        prepBriefHandler: this.prepBriefHandler,
        prepareHandler: this.prepareHandler,
        proactiveHandler: this.proactiveHandler,
        publishHandler: this.publishHandler,
        qualityHandler: this.qualityHandler,
        reviewHandler: this.reviewHandler,
        spawnHandler: this.spawnHandler,
        transferHandler: this.transferHandler,
        trendsHandler: this.trendsHandler,
        workflowHandler: this.workflowHandler,
        workspaceHandler: this.workspaceHandler,
      },
      toolName,
      params,
      ctx,
    );
  }
}
