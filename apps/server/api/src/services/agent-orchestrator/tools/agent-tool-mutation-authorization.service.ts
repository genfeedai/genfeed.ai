import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import {
  approvalGenerationConstraint,
  approvalGenerationQuote,
} from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.schema';
import { McpApprovalPolicyService } from '@api/collections/mcp-approvals/services/mcp-approval-policy.service';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { AGENT_RUNTIME_WORKFLOW_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import {
  getSystemWorkflowMetadata,
  isHiddenSystemWorkflowMetadata,
  SYSTEM_WORKFLOW_PRINCIPAL_ID,
} from '@api/collections/workflows/system-workflow.contract';
import { resolveApiKeyEffectiveMemberRole } from '@api/helpers/utils/auth/api-key-role.util';
import type { AgentPrepareToolHandler } from '@api/services/agent-orchestrator/tools/agent-prepare-tool-handler.service';
import { readPublishContentId } from '@api/services/agent-orchestrator/tools/agent-publish-mcp-draft-only.util';
import type { AgentPublishToolHandler } from '@api/services/agent-orchestrator/tools/agent-publish-tool-handler.service';
import type { AgentRouteRewriteService } from '@api/services/agent-orchestrator/tools/agent-route-rewrite.service';
import { AgentScheduleApprovalService } from '@api/services/agent-orchestrator/tools/agent-schedule-approval.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  hasTrustedMutationApproval,
  specializedConfirmationTool,
} from '@api/services/agent-orchestrator/tools/agent-tool-mutation-approval.util';
import type {
  AgentMutationAuthorization,
  ProactiveTextPostGrant,
} from '@api/services/agent-orchestrator/tools/agent-tool-mutation-policy.types';
import {
  WORKFLOW_FINGERPRINT_PARAMETER,
  workflowChangedRefusal,
} from '@api/services/agent-orchestrator/tools/agent-workflow-fingerprint-argument.util';
import { buildMutationApprovalCard } from '@api/services/agent-orchestrator/tools/mutation-approval-card';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PopulateBuilder } from '@api/shared/utils/populate/populate.util';
import type {
  AgentThreadModeValue,
  CuratedActionName,
} from '@genfeedai/actions';
import {
  AGENT_ACTION_CLASS,
  canStartPublishingSchedule,
  getAgentActionClass,
  getToolByName,
  getVisualGenerationReviewType,
  isMcpApprovalSkippable,
  requiresMcpApproval,
  resolveEffectiveMutationPolicy,
} from '@genfeedai/actions';
import { buildLogicalWriteKey } from '@genfeedai/actions/server';
import {
  ActionOrigin,
  AgentAutonomyMode,
  MemberRole,
  normalizeAgentAutonomyMode,
} from '@genfeedai/contracts';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import {
  evaluateMutationPolicy,
  MCP_ORIGIN_UNVERIFIED_ERROR,
  UNSUPPORTED_APPROVAL_ERROR,
} from '@genfeedai/mcp-kit';
import {
  type McpApproval,
  McpApprovalStatus,
  Prisma,
  WorkflowExecutionStatus,
} from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';
import { toPlainJson } from '@serializers/helpers/plain-json.helper';

/**
 * Handlers `AgentToolExecutorService` already owns that the mutation-policy
 * decision needs at call time. Passed in per call (rather than injected here)
 * so this service never depends on the executor's own dispatch table — that
 * would be a circular dependency back to the class it was extracted from.
 */
export type AgentMutationPolicyCollaborators = {
  prepareHandler: AgentPrepareToolHandler;
  publishHandler: AgentPublishToolHandler;
  routeRewriteService: AgentRouteRewriteService;
  dispatchPreview: (
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
  ) => Promise<AgentToolResult>;
};

/**
 * #4672 — per-thread agent-mode resolution and the mutation approval
 * lifecycle (pending / claimed / recorded), split out of
 * `AgentToolExecutorService` to keep that class's constructor and file size
 * within the `check:runtime-complexity` guard.
 */
@Traced()
@Injectable()
export class AgentToolMutationAuthorizationService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    @Optional()
    private readonly mcpApprovalsService?: McpApprovalsService,
    @Optional()
    private readonly agentThreadsService?: AgentThreadsService,
    @Optional()
    private readonly prisma?: PrismaService,
    @Optional()
    private readonly membersService?: MembersService,
    @Optional()
    private readonly mcpApprovalPolicy?: McpApprovalPolicyService,
    @Optional()
    private readonly scheduleApproval?: AgentScheduleApprovalService,
  ) {}

  /**
   * Resolves the thread's #4672 agent mode, or `undefined` when this call has
   * no thread at all — MCP, CLI, a recurring task, a system-triggered batch.
   * Those keep today's declared policy untouched
   * (`resolveEffectiveMutationPolicy` treats `undefined` that way); #4672
   * modes are a per-*thread* concept and do not apply outside one.
   *
   * Caller-provided modes are ignored. A call that has a thread but cannot resolve its
   * mode (storage unavailable, corrupt value) fails safe to Manual rather
   * than returning `undefined` — only "no thread" skips the matrix, never "a
   * thread whose mode we failed to read."
   *
   * The lookup is the acting member's own thread. A member sending a turn in a
   * thread shared with them (#9937) does not own it, so the owner's Auto
   * choice never approves what their turn does (#9963): their tools run in the
   * mode they saved for their own threads, Manual when they saved none.
   */
  async resolveAgentModeForContext(
    context: ToolExecutionContext,
  ): Promise<AgentThreadModeValue | undefined> {
    if (!context.threadId) {
      return undefined;
    }
    // The scope was re-proved against the live share just before this call.
    const scope = context.validatedScope;
    if (
      scope?.threadOwnerUserId &&
      scope.threadOwnerUserId !== context.userId &&
      scope.userId === context.userId
    ) {
      return this.resolveSavedDefaultMode(context.userId);
    }
    if (this.agentThreadsService) {
      const thread = await this.agentThreadsService.findOne({
        id: context.threadId,
        organizationId: context.organizationId,
        userId: context.userId,
        isDeleted: false,
      });
      const mode = (thread as { mode?: unknown } | null)?.mode;
      if (mode === 'auto' || mode === 'manual' || mode === 'plan') {
        return mode;
      }
    }
    return 'manual';
  }

  /** The member's saved default mode (#4672), Manual when absent or unreadable. */
  private async resolveSavedDefaultMode(
    userId: string,
  ): Promise<AgentThreadModeValue> {
    const setting = await this.prisma?.setting.findFirst({
      select: { agentMode: true },
      where: { isDeleted: false, userId },
    });
    const mode = setting?.agentMode;
    return mode === 'auto' || mode === 'plan' ? mode : 'manual';
  }

  async authorize(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
    collaborators: AgentMutationPolicyCollaborators,
  ): Promise<AgentMutationAuthorization> {
    const definition = getToolByName(toolName);
    const isAvailableOnSurface = Boolean(
      definition?.surfaces.agent || definition?.surfaces.mcp,
    );
    const agentMode = await this.resolveAgentModeForContext(context);
    let effectivePolicy = resolveEffectiveMutationPolicy(
      toolName,
      agentMode,
      definition?.mutationPolicy,
      parameters,
    );
    // An explicit capture redemption keeps the approved write's claim/replay contract
    // even if the thread changed from Manual to Auto after the confirmation.
    if (toolName === 'capture_memory' && context.approvedApprovalId) {
      effectivePolicy = 'approval-required';
    }
    const proactiveDraft = await this.resolveProactiveTextDraftConstraint(
      toolName,
      parameters,
      context,
    );
    if (proactiveDraft) return proactiveDraft;
    // MCP only waits on posting and media generation; any other tool runs at
    // once, however it is declared or priced (the handler still checks role
    // and credits, and create_post stays draft-only there).
    if (
      definition &&
      getActionOriginContext().origin === ActionOrigin.MCP &&
      !context.approvedApprovalId &&
      !context.isProactive &&
      (agentMode === undefined || agentMode === 'auto') &&
      !requiresMcpApproval(definition)
    )
      effectivePolicy = 'direct';
    // "Do not generate yet" and "show the cost first" hold a credit spender
    // for review in every mode, including Auto.
    if (
      context.isGenerationReviewRequested === true &&
      !context.approvedApprovalId &&
      getAgentActionClass(toolName) === AGENT_ACTION_CLASS.CREDIT_SPENDING
    ) {
      effectivePolicy = 'approval-required';
    }
    if (await this.isMcpApprovalWaived(toolName, context, effectivePolicy)) {
      effectivePolicy = 'direct';
    }
    // Auto and Plan skip the brand-context card, and a threadless run keeps
    // the declared direct policy. Enabling auto-publish is the exception:
    // the model must not remove the supervised lock without a confirmation.
    if (
      toolName === 'save_content_agent' &&
      parameters.autoPublish === true &&
      !context.approvedApprovalId
    ) {
      effectivePolicy = 'approval-required';
    }
    let approvalParameters = parameters;
    if (canStartPublishingSchedule(toolName)) {
      if (!this.scheduleApproval) {
        throw new Error('Schedule approval checks are unavailable.');
      }
      const requirement = await this.scheduleApproval.resolve(
        toolName,
        parameters,
        context,
      );
      if (
        context.approvedApprovalId &&
        context.approvedWorkflowFingerprint &&
        context.approvedWorkflowFingerprint !== requirement?.workflowFingerprint
      ) {
        return workflowChangedRefusal();
      }
      if (requirement) {
        effectivePolicy = 'approval-required';
        approvalParameters = {
          ...parameters,
          ...(requirement.workflowFingerprint
            ? {
                [WORKFLOW_FINGERPRINT_PARAMETER]:
                  requirement.workflowFingerprint,
              }
            : {}),
        };
      }
    }
    if (
      isAvailableOnSurface &&
      !context.approvedApprovalId &&
      effectivePolicy !== 'approval-required'
    ) {
      return { kind: 'execute' };
    }

    if (isAvailableOnSurface && !context.approvedApprovalId) {
      const preview = await this.resolveSpecializedPreview(
        toolName,
        parameters,
        context,
        collaborators,
      );
      if (preview) {
        return preview;
      }
    }

    return this.resolveApprovalDecision(
      toolName,
      approvalParameters,
      context,
      effectivePolicy,
      isAvailableOnSurface,
    );
  }

  /**
   * "Require approval for MCP requests" (organization policy and the member's own
   * setting, both on by default). When both are off, an MCP credit spender runs without
   * the approvals queue. Credit balance and quote checks still run in the handler, and
   * outbound, brand-context and other gated writes never qualify.
   */
  private async isMcpApprovalWaived(
    toolName: CuratedActionName,
    context: ToolExecutionContext,
    effectivePolicy: ReturnType<typeof resolveEffectiveMutationPolicy>,
  ): Promise<boolean> {
    if (
      effectivePolicy !== 'approval-required' ||
      context.approvedApprovalId ||
      context.threadId ||
      !this.mcpApprovalPolicy ||
      getActionOriginContext().origin !== ActionOrigin.MCP ||
      !isMcpApprovalSkippable(toolName)
    ) {
      return false;
    }
    return !(await this.mcpApprovalPolicy.isApprovalRequired(
      context.organizationId,
      context.userId,
    ));
  }

  private async resolveProactiveTextDraftConstraint(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<AgentMutationAuthorization | null> {
    if (
      toolName !== 'create_post' ||
      !context.isProactive ||
      (context.autonomyMode !== AgentAutonomyMode.SUPERVISED &&
        context.autonomyMode !== AgentAutonomyMode.AUTO_PUBLISH) ||
      context.approvedApprovalId ||
      context.confirmationOrigin ||
      readPublishContentId(parameters) ||
      getActionOriginContext().origin !== ActionOrigin.AGENT
    )
      return null;
    const denied: AgentMutationAuthorization = {
      kind: 'return',
      result: {
        success: false,
        creditsUsed: 0,
        error: 'Proactive text drafts require a trusted proactive execution.',
      },
    };
    const scope = context.validatedScope;
    if (
      !context.runId ||
      !context.strategyId ||
      !context.threadId ||
      !scope?.brandId ||
      scope.organizationId !== context.organizationId ||
      scope.userId !== context.userId ||
      scope.threadId !== context.threadId ||
      (context.brandId !== undefined && context.brandId !== scope.brandId)
    )
      return denied;
    if (!this.prisma)
      throw new Error('Proactive draft authorization storage is unavailable.');
    const grant = await this.prisma.$transaction(
      (tx) => this.resolveTrustedProactiveDraftGrant(tx, context),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    if (!grant) return denied;
    // An agent that opted into earned auto-publish runs the post through the
    // single publish gate, which schedules it only on a graduated platform (or
    // under AUTO_PUBLISH with every opt-in) and sends the rest to review.
    return grant === 'publish-gate'
      ? { kind: 'execute' }
      : { kind: 'execute', constraint: 'proactive-text-draft-only' };
  }

  private async resolveTrustedProactiveDraftGrant(
    tx: Prisma.TransactionClient,
    context: ToolExecutionContext,
  ): Promise<ProactiveTextPostGrant | null> {
    const [execution, thread, strategy] = await Promise.all([
      tx.workflowExecution.findFirst({
        where: {
          id: context.runId,
          organizationId: context.organizationId,
          userId: context.userId,
          isDeleted: false,
          status: WorkflowExecutionStatus.RUNNING,
        },
        select: {
          result: true,
          workflowId: true,
          workflowVersionId: true,
          workflow: {
            select: {
              id: true,
              organizationId: true,
              userId: true,
              isDeleted: true,
              metadata: true,
            },
          },
          workflowVersion: {
            select: { workflowId: true, organizationId: true, userId: true },
          },
        },
      }),
      tx.agentThread.findFirst({
        where: {
          id: context.threadId,
          organizationId: context.organizationId,
          userId: context.userId,
          isDeleted: false,
        },
        select: {
          brandId: true,
          agentStrategyId: true,
          contextVersion: true,
          status: true,
          mode: true,
        },
      }),
      tx.agentStrategy.findFirst({
        where: {
          id: context.strategyId,
          organizationId: context.organizationId,
          userId: context.userId,
          brandId: context.validatedScope?.brandId,
          isDeleted: false,
          isActive: true,
          organization: { isDeleted: false },
          brand: { organizationId: context.organizationId, isDeleted: false },
        },
        select: { config: true, policies: true },
      }),
    ]);
    if (!execution || !thread || !strategy) return null;
    const workflow = execution.workflow;
    const version = execution.workflowVersion;
    const config = this.readProactiveDraftRecord(strategy.config);
    const mode = config?.autonomyMode;
    const isTrusted = Boolean(
      config &&
        config.isEnabled !== false &&
        (mode === undefined ||
          (typeof mode === 'string' &&
            Object.values(AgentAutonomyMode).some(
              (value) => value === mode.trim().toUpperCase(),
            ))) &&
        normalizeAgentAutonomyMode(mode) === context.autonomyMode &&
        thread.brandId === context.validatedScope?.brandId &&
        thread.agentStrategyId === context.strategyId &&
        thread.contextVersion === context.validatedScope?.contextVersion &&
        thread.status?.toLowerCase() !== 'archived' &&
        (thread.mode === 'manual' || thread.mode === 'auto') &&
        !workflow.isDeleted &&
        workflow.id === execution.workflowId &&
        workflow.organizationId === SYSTEM_WORKFLOW_PRINCIPAL_ID &&
        workflow.userId === SYSTEM_WORKFLOW_PRINCIPAL_ID &&
        isHiddenSystemWorkflowMetadata(workflow.metadata) &&
        getSystemWorkflowMetadata(workflow.metadata)?.canonicalId ===
          AGENT_RUNTIME_WORKFLOW_IDS.TURN &&
        version.workflowId === execution.workflowId &&
        version.organizationId === SYSTEM_WORKFLOW_PRINCIPAL_ID &&
        version.userId === SYSTEM_WORKFLOW_PRINCIPAL_ID &&
        this.hasTrustedProactiveDraftEnvelope(execution.result, context),
    );
    if (!isTrusted) return null;
    const publishPolicy = this.readProactiveDraftRecord(
      this.readProactiveDraftRecord(strategy.policies)?.publishPolicy,
    );
    return publishPolicy?.autoPublishEnabled === true
      ? 'publish-gate'
      : 'draft-only';
  }

  private hasTrustedProactiveDraftEnvelope(
    result: unknown,
    context: ToolExecutionContext,
  ): boolean {
    const envelope = this.readProactiveDraftRecord(result);
    const inputs = this.readProactiveDraftRecord(envelope?.inputValues);
    const request = this.readProactiveDraftRecord(inputs?.request);
    const metadata = this.readProactiveDraftRecord(envelope?.metadata);
    return Boolean(
      request &&
        metadata &&
        request.source === 'proactive' &&
        request.strategyId === context.strategyId &&
        request.threadId === context.threadId &&
        request.brandId === context.validatedScope?.brandId &&
        request.autonomyMode === context.autonomyMode &&
        typeof request.creditBudget === 'number' &&
        Number.isFinite(request.creditBudget) &&
        request.creditBudget > 0 &&
        metadata.source === 'proactive' &&
        metadata.isSystemAction === true &&
        metadata.canonicalId === AGENT_RUNTIME_WORKFLOW_IDS.TURN &&
        metadata.actionType === AGENT_RUNTIME_WORKFLOW_IDS.TURN &&
        metadata.strategyId === context.strategyId &&
        metadata.threadId === context.threadId &&
        metadata.brandId === context.validatedScope?.brandId,
    );
  }

  private readProactiveDraftRecord(
    value: unknown,
  ): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  /**
   * The "Generate"/"Post" review-card preview path: a specialized confirmation
   * tool renders its own preview card instead of the generic pending-approval
   * card, and a confirmed click (`confirmationOrigin: 'thread-ui-action'`)
   * bypasses the gate it itself triggered. Returns `null` when `toolName`
   * isn't a specialized confirmation tool, so the caller falls through to the
   * generic approval-record decision.
   */
  private async resolveSpecializedPreview(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
    collaborators: AgentMutationPolicyCollaborators,
  ): Promise<AgentMutationAuthorization | null> {
    const visualGenerationReviewType = getVisualGenerationReviewType(
      toolName,
      parameters,
    );
    const specialized =
      visualGenerationReviewType !== undefined ||
      specializedConfirmationTool(toolName, parameters);
    if (!specialized) {
      return null;
    }
    if (context.confirmationOrigin === 'thread-ui-action') {
      return { kind: 'execute' };
    }

    const previewContext = {
      ...context,
      confirmationOrigin: undefined,
      approvedApprovalId: undefined,
    };
    const result = visualGenerationReviewType
      ? await collaborators.prepareHandler.prepareGeneration(
          {
            ...parameters,
            generationType: visualGenerationReviewType,
          },
          previewContext,
        )
      : toolName === 'create_post'
        ? await collaborators.publishHandler.preparePost(
            parameters,
            previewContext,
          )
        : await collaborators.dispatchPreview(
            toolName,
            { ...parameters, confirmed: false },
            previewContext,
          );
    return {
      kind: 'return',
      result: await collaborators.routeRewriteService.scopeToolResultHrefs(
        result,
        context,
      ),
    };
  }

  /**
   * The generic approval-record path: looks up (or reconciles) an existing
   * MCP approval for this exact logical write and turns it into an execute /
   * replay / reject / create-pending outcome.
   */
  private async resolveApprovalDecision(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
    effectivePolicy: ReturnType<typeof resolveEffectiveMutationPolicy>,
    isAvailableOnSurface: boolean,
  ): Promise<AgentMutationAuthorization> {
    const idempotencyKey = buildLogicalWriteKey({
      arguments: parameters,
      organizationId: context.organizationId,
      threadId: context.threadId,
      scope: context.validatedScope,
      toolName,
      userId: context.userId,
    });
    const existing =
      context.approvedApprovalId && this.mcpApprovalsService
        ? await this.mcpApprovalsService.findOwned(
            context.approvedApprovalId,
            context.organizationId,
          )
        : this.mcpApprovalsService
          ? await this.mcpApprovalsService.findActiveByIdempotencyKey(
              context.organizationId,
              idempotencyKey,
            )
          : null;
    const reviewer = await this.resolveApprovalReviewer(context, existing);
    const hasTrustedApproval = hasTrustedMutationApproval(
      toolName,
      parameters,
      reviewer.context,
      existing,
    );
    const decision = evaluateMutationPolicy({
      existing: existing
        ? {
            result: (existing.result as Record<string, unknown> | null) ?? null,
            status: existing.status as 'APPROVED' | 'DECLINED' | 'PENDING',
          }
        : undefined,
      hasTrustedApproval,
      hostSupportsApproval: context.hostSupportsApproval,
      isAvailableOnSurface,
      policy: effectivePolicy,
    });

    if (decision.kind === 'execute') {
      const redeemsVisualQuote =
        Boolean(context.approvedApprovalId) &&
        toolName === 'generate' &&
        (parameters.type === 'image' || parameters.type === 'video');
      if (effectivePolicy !== 'approval-required' && !redeemsVisualQuote) {
        return { kind: 'execute' };
      }
      const claimed = await this.claimApprovedMutation(
        toolName,
        parameters,
        context,
        existing,
      );
      return reviewer.executeAsUserId && claimed.kind === 'execute'
        ? {
            ...claimed,
            executeAsUserId: reviewer.executeAsUserId,
            ...(reviewer.approvedByUserId
              ? { approvedByUserId: reviewer.approvedByUserId }
              : {}),
          }
        : claimed;
    }

    if (decision.kind === 'replay') {
      if (
        typeof decision.result.success !== 'boolean' ||
        typeof decision.result.creditsUsed !== 'number'
      ) {
        throw new Error('Stored approval result is not a valid agent result');
      }
      return {
        kind: 'return',
        result: {
          ...decision.result,
          approvalId: existing?.id,
          approvalStatus: 'approved',
          creditsUsed: 0,
          mutationPolicy: 'approval-required',
          success: decision.result.success,
        },
      };
    }

    if (decision.kind === 'reject') {
      return {
        kind: 'return',
        result: {
          creditsUsed: 0,
          error: this.describeRejection(toolName, decision.error, context),
          mutationPolicy: effectivePolicy,
          success: false,
        },
      };
    }

    return this.createMutationApproval(toolName, parameters, context);
  }

  /**
   * An MCP call whose origin proof did not match runs as an ordinary caller, so
   * a write the MCP surface runs at once waits for an approval that no host can
   * show. Say so, instead of blaming the host, and log it for the operator.
   */
  private describeRejection(
    toolName: CuratedActionName,
    error: string,
    context: ToolExecutionContext,
  ): string {
    if (
      error !== UNSUPPORTED_APPROVAL_ERROR ||
      !getActionOriginContext().isMcpOriginProofRejected
    ) {
      return error;
    }
    this.loggerService.error(
      `Refused ${toolName} for organization ${context.organizationId}: the request carried an MCP origin proof that does not match this API's GENFEEDAI_API_KEY`,
      this.constructorName,
    );
    return MCP_ORIGIN_UNVERIFIED_ERROR;
  }

  /**
   * Who may redeem an approval: the member who queued it, or a reviewer acting
   * for them. A reviewer is a platform super admin (decided by the HTTP layer
   * via `approvalReviewerAuthorized`) or an active organization OWNER/ADMIN,
   * decided here from membership, never from client input. A reviewer's
   * redemption executes as the recorded requester, who must still be an active
   * member. Threaded or scoped approvals are never reviewer-redeemable.
   *
   * The reviewer is the authorizing party, so `approvedByUserId` names them for
   * schedule binding, but only when they are verified live as an active member:
   * a platform super admin who is not a member of the organization authorizes
   * the action without ever becoming a schedule actor.
   */
  private async resolveApprovalReviewer(
    context: ToolExecutionContext,
    approval: McpApproval | null,
  ): Promise<{
    approvedByUserId?: string;
    context: ToolExecutionContext;
    executeAsUserId?: string;
  }> {
    if (!context.approvedApprovalId || !approval) return { context };
    if (approval.userId === context.userId) return { context };
    if (context.threadId || context.validatedScope) return { context };

    const isReviewer =
      context.approvalReviewerAuthorized === true ||
      (await this.isOrganizationAdmin(context));
    if (!isReviewer) return { context };

    if (
      !(await this.isActiveOrganizationMember(
        approval.userId,
        context.organizationId,
      ))
    ) {
      throw new Error(
        'Approval requester is no longer an active member of this organization',
      );
    }
    const isReviewerMember =
      context.approvalReviewerAuthorized === true
        ? await this.isActiveOrganizationMember(
            context.userId,
            context.organizationId,
          )
        : true;
    return {
      ...(isReviewerMember ? { approvedByUserId: context.userId } : {}),
      context: { ...context, approvalReviewerAuthorized: true },
      executeAsUserId: approval.userId,
    };
  }

  private async isOrganizationAdmin(
    context: ToolExecutionContext,
  ): Promise<boolean> {
    if (!this.membersService) return false;
    const member = (await this.membersService.findOne(
      {
        isActive: true,
        isDeleted: false,
        organizationId: context.organizationId,
        userId: context.userId,
      },
      [PopulateBuilder.withFields('role', ['id', 'key', 'label'])],
    )) as { role?: { key?: string } } | null;
    const membershipRole = member?.role?.key as MemberRole | undefined;
    if (!membershipRole) return false;
    const effectiveRole = resolveApiKeyEffectiveMemberRole(
      context.apiKeyContext ?? {},
      membershipRole,
    );
    return (
      effectiveRole === MemberRole.OWNER || effectiveRole === MemberRole.ADMIN
    );
  }

  private async isActiveOrganizationMember(
    userId: string,
    organizationId: string,
  ): Promise<boolean> {
    if (!this.membersService) return false;
    const member = await this.membersService.findOne({
      isActive: true,
      isDeleted: false,
      organizationId,
      userId,
    });
    return Boolean(member);
  }

  private async createMutationApproval(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<AgentMutationAuthorization> {
    if (!this.mcpApprovalsService) {
      throw new Error(
        'Approval service unavailable. Please retry when approval storage is available.',
      );
    }
    const approval = await this.mcpApprovalsService.createPending(
      context.organizationId,
      context.userId,
      toolName,
      parameters,
      {
        threadId: context.threadId,
        scope: context.validatedScope,
        generationContext: {
          generationSettings: context.generationSettings,
          generationModelOverride: context.generationModelOverride,
          generationPriority: context.generationPriority,
          attachmentUrls: context.attachmentUrls,
        },
      },
    );
    if (!approval?.id) {
      throw new Error('Approval storage did not return a pending approval id');
    }

    return {
      kind: 'return',
      result: {
        approvalId: approval.id,
        approvalStatus: 'pending',
        creditsUsed: 0,
        data: {
          approvalId: approval.id,
          mutationPolicy: 'approval-required',
          status: 'pending',
          toolName,
        },
        mutationPolicy: 'approval-required',
        requiresConfirmation: true,
        nextActions: [
          buildMutationApprovalCard(
            approval.id,
            toolName,
            parameters,
            context,
            approvalGenerationQuote(approval.pricingQuote),
          ),
        ],
        success: true,
      },
    };
  }

  private async claimApprovedMutation(
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
    context: ToolExecutionContext,
    existing: McpApproval | null,
  ): Promise<AgentMutationAuthorization> {
    if (!this.mcpApprovalsService)
      throw new Error('Approval service unavailable');
    const approval =
      existing ??
      (await this.mcpApprovalsService.createPending(
        context.organizationId,
        context.userId,
        toolName,
        parameters,
        { threadId: context.threadId, scope: context.validatedScope },
      ));
    if (approval.status === McpApprovalStatus.PENDING) {
      await this.mcpApprovalsService.resolve(
        approval.id,
        context.organizationId,
        'approve',
        undefined,
        context.apiKeyContext,
      );
    }
    if (
      !(await this.mcpApprovalsService.claimExecution(
        approval.id,
        context.organizationId,
      ))
    ) {
      throw new Error(
        'Approved mutation is already executing or awaiting outcome reconciliation',
      );
    }
    return {
      kind: 'execute',
      approvalId: approval.id,
      ...(toolName === 'generate' &&
      (parameters.type === 'image' || parameters.type === 'video')
        ? {
            approvedGenerationQuote: approvalGenerationConstraint(
              approval.pricingQuote,
            ),
          }
        : {}),
    };
  }

  async recordApprovedMutationResult(
    approvalId: string | undefined,
    organizationId: string,
    result: AgentToolResult,
  ): Promise<void> {
    if (!approvalId || !this.mcpApprovalsService) return;
    const serializedResult = toPlainJson({ ...result });
    try {
      await this.mcpApprovalsService.attachResult(
        approvalId,
        organizationId,
        serializedResult,
      );
    } catch {
      // Retry the same outcome once. Retain the claim if both writes fail:
      // replaying a completed mutation is unsafe without downstream idempotency.
      try {
        await this.mcpApprovalsService.attachResult(
          approvalId,
          organizationId,
          serializedResult,
        );
      } catch (error: unknown) {
        this.loggerService.error(
          `Approved mutation result persistence failed for approval ${approvalId} in organization ${organizationId}; outcome reconciliation required`,
          this.constructorName,
        );
        throw error;
      }
    }
  }
}
