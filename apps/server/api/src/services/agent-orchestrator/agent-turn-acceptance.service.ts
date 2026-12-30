import { createHash } from 'node:crypto';
import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import {
  SPEND_RUN_METADATA_KEY,
  SPEND_STRATEGY_METADATA_KEY,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import { buildModelChoicesConfig } from '@api/collections/agent-threads/utils/agent-thread-model-choices.util';
import { SettingsService } from '@api/collections/settings/services/settings.service';
import { normalizeRequestedSkillSlugs } from '@api/collections/skills/utils/requested-skill-slugs.util';
import { HELPER_AGENT_TURN_SOURCE } from '@api/collections/workflows/system-workflow-definition';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { AgentScopeContextService } from '@api/index';
import { AgentStreamPublisherService } from '@api/services/agent-orchestrator/agent-stream-publisher.service';
import type {
  AgentChatContext,
  AgentChatRequest,
} from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import type { HelperRunLimits } from '@api/services/agent-spawn/helper-credit-budget.util';
import { AgentThreadEngineService } from '@api/services/agent-threading/services/agent-thread-engine.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  AgentMessageRole,
  AgentThreadStatus,
  AgentType,
  BrandInterviewStatus,
  DEFAULT_AGENT_THREAD_MODE,
  normalizeAgentThreadMode,
} from '@genfeedai/contracts';
import {
  type AgentInputRequestOption,
  type AgentTurnAcknowledgement,
  toAgentScopeMetadata,
  type ValidatedAgentScope,
} from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';

const LEADING_COMMA_PATTERN = /^,\s*/;
const UNSAFE_IDENTIFIER_CHARS_PATTERN = /[^a-zA-Z0-9_-]/g;

function matchMultiSelectOptions(
  content: string,
  options: AgentInputRequestOption[],
): AgentInputRequestOption[] {
  let remaining = content.trim();
  const selected = new Map<string, AgentInputRequestOption>();
  const sorted = [...options].sort((a, b) => b.label.length - a.label.length);
  while (remaining) {
    const option = sorted.find((candidate) => {
      const label = candidate.label.toLowerCase();
      const text = remaining.toLowerCase();
      return text === label || text.startsWith(`${label},`);
    });
    if (!option) return [];
    selected.set(option.id, option);
    remaining = remaining
      .slice(option.label.length)
      .replace(LEADING_COMMA_PATTERN, '')
      .trim();
  }
  return [...selected.values()];
}

interface AcceptanceThread {
  brandId: string | null;
  contextVersion: number;
  source?: string | null;
  status?: string | null;
}

function isArchivedThread(thread: AcceptanceThread): boolean {
  return String(thread.status).toLowerCase() === 'archived';
}

/** The thread must still be what the scope was read from. */
function assertThreadMatchesScope(
  thread: AcceptanceThread,
  scope: ValidatedAgentScope | undefined,
): void {
  if (
    (thread.brandId ?? null) !== (scope?.brandId ?? null) ||
    Number(thread.contextVersion ?? 1) !== scope?.contextVersion
  ) {
    throw new ConflictException(
      'The thread context changed. Please retry the turn.',
    );
  }
}

const AGENT_TURN_WORKFLOW_ID = 'agent.turn.execute';
const BRAND_INTERVIEW_MAX_TURNS = 24;
const ARCHIVED_THREAD_WRITE_ERROR =
  'This thread is archived. Unarchive it before sending messages or running actions.';

/**
 * Deterministic idempotency key for an agent-turn workflow execution.
 *
 * Callers that need to recover the execution a turn produced — without holding
 * the acknowledgement — resolve it through the
 * `[organizationId, idempotencyKey]` unique index rather than reconstructing an
 * id. Execution ids are cuids and carry no derivable structure.
 */
export function buildAgentTurnIdempotencyKey(
  organizationId: string,
  userId: string,
  clientRequestId: string,
): string {
  return [AGENT_TURN_WORKFLOW_ID, organizationId, userId, clientRequestId].join(
    ':',
  );
}

function stableUuid(...parts: string[]): string {
  const hex = createHash('sha256').update(parts.join('\u001f')).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** Ties a helper's spend to the run and strategy its budget came from. */
function helperSpendMetadata(
  helperLimits: HelperRunLimits | undefined,
): Record<string, string> {
  return helperLimits?.budget
    ? {
        [SPEND_RUN_METADATA_KEY]: helperLimits.budget.parentRunId,
        [SPEND_STRATEGY_METADATA_KEY]: helperLimits.budget.strategyId,
      }
    : {};
}

function turnSource(helperLimits: HelperRunLimits | undefined): string {
  return helperLimits
    ? HELPER_AGENT_TURN_SOURCE
    : 'AgentTurnAcceptanceService.accept';
}

@Traced()
@Injectable()
export class AgentTurnAcceptanceService {
  constructor(
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
    private readonly scopeService: AgentScopeContextService,
    private readonly workflowRunner: SystemWorkflowRunnerService,
    private readonly agentMessagesService: AgentMessagesService,
    private readonly threadEngine: AgentThreadEngineService,
    private readonly streamPublisher: AgentStreamPublisherService,
    private readonly turnClaims: AgentTurnClaimsService,
    @Optional()
    private readonly settingsService?: SettingsService,
  ) {}

  /**
   * `helperLimits` comes from the spawn service only. A budget or autonomy mode
   * on the request itself is never read, so no client can set one.
   */
  async accept(
    request: AgentChatRequest & { clientRequestId: string },
    context: AgentChatContext,
    helperLimits?: HelperRunLimits,
  ): Promise<AgentTurnAcknowledgement> {
    request = {
      ...request,
      requestedSkillSlugs: normalizeRequestedSkillSlugs(
        request.requestedSkillSlugs,
      ),
    };
    const { organizationId } = context;
    const idempotencyKey = buildAgentTurnIdempotencyKey(
      organizationId,
      context.idempotencyUserId ?? context.userId,
      request.clientRequestId,
    );
    const preparedScope = await this.scopeService.prepareForTurn({
      expectedContextVersion: request.expectedContextVersion,
      organizationId,
      // A member with a live collaborate share sends turns in a thread they
      // do not own; the turn runs as them, never as the owner (#9937).
      isSharedCollaborationAllowed: true,
      requestedBrandId: request.brandId,
      threadId: request.threadId,
      userId: context.userId,
      isApiKey: context.apiKeyContext?.isApiKey,
      apiKeyId: context.apiKeyContext?.apiKeyId,
      scopes: context.apiKeyContext?.scopes,
    });
    const threadId =
      preparedScope.existingScope?.threadId ??
      this.newThreadId(context, request.clientRequestId);
    const existingScope = preparedScope.existingScope;
    const existingThread = existingScope
      ? await this.loadThread(
          threadId,
          context,
          existingScope.threadOwnerUserId ?? context.userId,
        )
      : undefined;
    if (existingThread && isArchivedThread(existingThread)) {
      return this.replayAcceptedTurn(
        threadId,
        existingThread,
        request,
        context,
      );
    }
    if (existingThread) {
      await this.turnClaims.assertNotRunningLocally(threadId, organizationId);
      assertThreadMatchesScope(existingThread, existingScope);
    }
    if (request.agentType === AgentType.BRAND_INTERVIEW) {
      await this.assertBrandInterviewTurnAllowed(
        organizationId,
        existingThread?.brandId ?? preparedScope.initialBrandId,
        idempotencyKey,
      );
    }
    const thread =
      existingThread ??
      (await this.createThread(threadId, request, context, preparedScope));
    // A send that names no thread reaches the thread an earlier attempt made.
    if (isArchivedThread(thread)) {
      return this.replayAcceptedTurn(threadId, thread, request, context);
    }
    const contextVersion = Number(thread.contextVersion ?? 1);
    const scope =
      existingScope ??
      (await this.resolveNewThreadScope(threadId, thread.brandId, context));
    // A pending question was put to the owner's turn: another member's
    // message never answers it. Nor does the answer to another question, or
    // work handed over from another thread.
    if (
      existingScope &&
      !existingScope.threadOwnerUserId &&
      !context.answeredInputRequestId &&
      !request.transferId
    )
      await this.resolveActiveInput(threadId, request.content, {
        ...context,
        scope,
      });
    const contextId = `${threadId}:v${contextVersion}`;
    const queuedAt = new Date().toISOString();
    const { executionId } = await this.workflowRunner.enqueueWorkflow(
      {
        actionType: AGENT_TURN_WORKFLOW_ID,
        canonicalId: AGENT_TURN_WORKFLOW_ID,
        idempotencyKey,
        inputValues: {
          request: this.buildDurableTurnRequest({
            brandId: thread.brandId,
            context,
            contextVersion,
            helperLimits,
            request,
            threadId,
          }),
        },
        metadata: {
          clientRequestId: request.clientRequestId,
          contextId,
          source: request.source ?? 'agent',
          threadId,
          ...helperSpendMetadata(helperLimits),
        },
        organizationId,
        source: turnSource(helperLimits),
        userId: context.userId,
      },
      { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
    );

    await this.publishTurnAccepted({
      clientRequestId: request.clientRequestId,
      organizationId,
      runId: executionId,
      threadId,
      userId: context.userId,
    });

    await this.persistUserMessage(
      request,
      context,
      scope,
      threadId,
      executionId,
    );

    this.logAcceptedTurn(request, context, executionId, threadId);

    return {
      brandId: thread.brandId ?? undefined,
      clientRequestId: request.clientRequestId,
      contextId,
      contextVersion,
      executionId,
      queuedAt,
      status: 'queued',
      threadId,
    };
  }

  private resolveNewThreadScope(
    threadId: string,
    brandId: string | null | undefined,
    context: AgentChatContext,
  ) {
    return this.scopeService.resolveCreatedThreadScope({
      apiKeyId: context.apiKeyContext?.apiKeyId,
      brandId: brandId ?? undefined,
      isApiKey: context.apiKeyContext?.isApiKey,
      organizationId: context.organizationId,
      scopes: context.apiKeyContext?.scopes,
      threadId,
      userId: context.userId,
    });
  }

  /**
   * An archived thread takes no new turn. A send that was accepted before the
   * archive, sent again, still gets that turn, with nothing queued or written.
   * The user message carrying the run's id is what acceptance leaves behind.
   */
  private async replayAcceptedTurn(
    threadId: string,
    thread: AcceptanceThread,
    request: AgentChatRequest & { clientRequestId: string },
    context: AgentChatContext,
  ): Promise<AgentTurnAcknowledgement> {
    const execution = await this.prisma.workflowExecution.findFirst({
      select: { createdAt: true, id: true },
      where: scopedWhere(context.organizationId, {
        idempotencyKey: buildAgentTurnIdempotencyKey(
          context.organizationId,
          context.idempotencyUserId ?? context.userId,
          request.clientRequestId,
        ),
      }),
    });
    const accepted =
      execution &&
      (await this.prisma.agentMessage.findFirst({
        select: { id: true },
        where: scopedWhere(context.organizationId, {
          id: execution.id,
          threadId,
        }),
      }));
    if (!accepted) {
      throw new BadRequestException(ARCHIVED_THREAD_WRITE_ERROR);
    }
    const contextVersion = Number(thread.contextVersion ?? 1);
    return {
      brandId: thread.brandId ?? undefined,
      clientRequestId: request.clientRequestId,
      contextId: `${threadId}:v${contextVersion}`,
      contextVersion,
      executionId: execution.id,
      queuedAt: execution.createdAt.toISOString(),
      status: 'queued',
      threadId,
    };
  }

  private async assertBrandInterviewTurnAllowed(
    organizationId: string,
    brandId: string | null | undefined,
    requestId: string,
  ): Promise<void> {
    if (!brandId) {
      throw new BadRequestException('Brand interview turns require a brand.');
    }
    const activeSession = await this.prisma.brandInterview.findFirst({
      select: { agentTurnRequestIds: true, id: true },
      where: scopedWhere(organizationId, {
        brandId,
        status: BrandInterviewStatus.IN_PROGRESS,
      }),
    });
    if (!activeSession) {
      throw new ForbiddenException(
        'An active brand interview session is required for brand interview turns.',
      );
    }
    if (activeSession.agentTurnRequestIds.includes(requestId)) return;
    // The conditional increment is the budget boundary, including concurrent
    // requests on different threads. Retries reuse their reservation.
    const reserved = await this.prisma.brandInterview.updateMany({
      data: {
        agentTurnCount: { increment: 1 },
        agentTurnRequestIds: { push: requestId },
      },
      where: scopedWhere(organizationId, {
        id: activeSession.id,
        brandId,
        status: BrandInterviewStatus.IN_PROGRESS,
        agentTurnCount: { lt: BRAND_INTERVIEW_MAX_TURNS },
        NOT: { agentTurnRequestIds: { has: requestId } },
      }),
    });
    if (reserved.count === 0) {
      const retry = await this.prisma.brandInterview.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, {
          id: activeSession.id,
          brandId,
          status: BrandInterviewStatus.IN_PROGRESS,
          agentTurnRequestIds: { has: requestId },
        }),
      });
      if (retry) return;
      throw new BadRequestException(
        'This brand interview session has reached its turn limit.',
      );
    }
  }

  /** The durable request the queued turn executes from. */
  private buildDurableTurnRequest(input: {
    brandId: string | null | undefined;
    context: AgentChatContext;
    contextVersion: number;
    helperLimits: HelperRunLimits | undefined;
    request: AgentChatRequest & { clientRequestId: string };
    threadId: string;
  }): Record<string, unknown> {
    const {
      brandId,
      context,
      contextVersion,
      helperLimits,
      request,
      threadId,
    } = input;
    return {
      content: request.content,
      generationEntry:
        getActionOriginContext().generationEntry ?? context.generationEntry,
      hostSupportsApproval: request.hostSupportsApproval === true,
      // The authenticated principal rides the durable request so the queued
      // turn can bind schedules to it without ever inferring one.
      ...(context.initiatingPrincipal
        ? { initiatingPrincipal: context.initiatingPrincipal }
        : {}),
      clientRequestId: request.clientRequestId,
      threadId,
      ...(request.isSubAgent ? { isSubAgent: true } : {}),
      ...(request.agentType ? { agentType: request.agentType } : {}),
      ...(request.artifactReferences?.length
        ? { artifactReferences: request.artifactReferences }
        : {}),
      ...(request.attachments?.length
        ? { attachments: request.attachments }
        : {}),
      ...(brandId ? { brandId } : {}),
      // Acceptance has already loaded and authorized this exact thread
      // version. Pin it into the durable request so the execution
      // revalidates the same scope instead of downgrading to a missing
      // version context.
      expectedContextVersion: contextVersion,
      ...(request.generationMode
        ? { generationMode: request.generationMode }
        : {}),
      ...(request.generationSettings
        ? { generationSettings: request.generationSettings }
        : {}),
      ...(request.requestedSkillSlugs
        ? { requestedSkillSlugs: request.requestedSkillSlugs }
        : {}),
      ...(request.knowledgeSelection
        ? { knowledgeSelection: request.knowledgeSelection }
        : {}),
      ...(request.model ? { model: request.model } : {}),
      ...(request.pageContext ? { pageContext: request.pageContext } : {}),
      ...(request.agentMode !== undefined
        ? { agentMode: request.agentMode }
        : {}),
      ...(request.source ? { source: request.source } : {}),
      ...(request.systemPromptOverride
        ? { systemPromptOverride: request.systemPromptOverride }
        : {}),
      ...(request.transferId ? { transferId: request.transferId } : {}),
      ...(helperLimits ? { autonomyMode: helperLimits.autonomyMode } : {}),
      ...(helperLimits?.budget
        ? {
            creditBudget: helperLimits.budget.creditBudget,
            strategyId: helperLimits.budget.strategyId,
          }
        : {}),
    };
  }

  private logAcceptedTurn(
    request: AgentChatRequest & { clientRequestId: string },
    context: AgentChatContext,
    executionId: string,
    threadId: string,
  ): void {
    this.logger.log('Agent turn workflow accepted', {
      clientRequestId: request.clientRequestId,
      executionId,
      organizationId: context.organizationId,
      threadId,
    });
  }

  private async persistUserMessage(
    request: AgentChatRequest,
    context: AgentChatContext,
    scope: ValidatedAgentScope,
    threadId: string,
    executionId: string,
  ): Promise<void> {
    // Acceptance owns the durable user turn. Persisting it only inside the
    // execution left titled, zero-message threads whenever provider
    // resolution failed before the generation loop reached its own idempotent
    // message upsert. The execution reuses this id, so its later write is a
    // no-op while the transcript is complete at acknowledgement.
    await this.agentMessagesService.addMessage({
      artifactReferences: request.artifactReferences,
      brandId: scope.brandId,
      content: request.content,
      id: executionId,
      metadata: {
        agentScope: toAgentScopeMetadata(scope),
        ...(request.generationMode
          ? { generationMode: request.generationMode }
          : {}),
        ...(request.generationSettings
          ? { generationSettings: request.generationSettings }
          : {}),
        ...(request.requestedSkillSlugs
          ? { requestedSkillSlugs: request.requestedSkillSlugs }
          : {}),
        ...(request.knowledgeSelection
          ? { knowledgeSelection: request.knowledgeSelection }
          : {}),
        ...(request.transferId
          ? {
              agentTransfer: {
                direction: 'inbound',
                transferId: request.transferId,
              },
            }
          : {}),
        ...(request.attachments?.length
          ? { attachments: request.attachments }
          : {}),
      },
      organizationId: context.organizationId,
      role: AgentMessageRole.USER,
      room: threadId,
      userId: context.userId,
    });
  }

  private async publishTurnAccepted(
    data: Omit<
      Parameters<AgentStreamPublisherService['publishTurnAccepted']>[0],
      'acceptedAt'
    >,
  ): Promise<void> {
    try {
      await this.streamPublisher.publishTurnAccepted({
        ...data,
        acceptedAt: new Date().toISOString(),
      });
    } catch {
      this.logger.warn('Agent turn accepted publication failed', {
        runId: data.runId
          .replace(UNSAFE_IDENTIFIER_CHARS_PATTERN, '')
          .slice(0, 128),
      });
    }
  }

  /**
   * A new thread with no explicit mode on the request starts in the user's
   * saved `Setting.agentMode` preference (#4672) — Manual when the user has
   * never configured one, or when settings storage is unavailable.
   */
  private async resolveDefaultAgentMode(userId: string) {
    if (!this.settingsService) {
      return DEFAULT_AGENT_THREAD_MODE;
    }
    const settings = await this.settingsService.findOne({ userId });
    return normalizeAgentThreadMode(
      (settings as { agentMode?: unknown } | null)?.agentMode,
    );
  }

  private newThreadId(context: AgentChatContext, clientRequestId: string) {
    return stableUuid(
      'agent-turn-thread',
      context.organizationId,
      context.userId,
      clientRequestId,
    );
  }

  private async resolveActiveInput(
    threadId: string,
    contentValue: string,
    context: AgentChatContext,
  ): Promise<void> {
    try {
      const snapshot = await this.threadEngine.getSnapshot(
        threadId,
        context.organizationId,
        context.userId,
      );
      const pending = snapshot.pendingInputRequests?.at(-1);
      if (pending && typeof contentValue === 'string' && contentValue.trim()) {
        const content = contentValue.trim();
        const matchingOption = pending.options.find(
          (option) =>
            option.id === content ||
            option.label.toLowerCase() === content.toLowerCase(),
        );
        const selectedOptions =
          pending.isMultiSelect === true
            ? matchMultiSelectOptions(content, pending.options)
            : [];
        const hasValidSelections =
          selectedOptions.length > 0 &&
          selectedOptions.every((option) => option !== undefined);
        const allowsFreeText =
          pending.allowFreeText !== false ||
          Boolean(
            pending.questions?.some(
              (question) => question.allowFreeText !== false,
            ),
          );
        if (allowsFreeText || matchingOption || hasValidSelections) {
          await this.threadEngine.resolveInputRequest({
            threadId,
            organizationId: context.organizationId,
            userId: context.userId,
            ...(context.scope
              ? {
                  brandId: context.scope.brandId,
                  contextVersion: context.scope.contextVersion,
                }
              : {}),
            requestId: pending.requestId,
            answer: hasValidSelections
              ? selectedOptions.map((option) => option.label).join(', ')
              : (matchingOption?.id ?? content),
            ...(hasValidSelections
              ? {
                  optionIds: selectedOptions.flatMap((option) =>
                    option ? [option.id] : [],
                  ),
                }
              : {}),
          });
        }
      }
    } catch (error: unknown) {
      this.logger.warn(
        'Pending agent input could not be resolved before accepting the turn',
        {
          threadId,
          organizationId: context.organizationId,
          error: error instanceof Error ? error.message : String(error),
        },
      );
    }
  }

  private async loadThread(
    threadId: string,
    context: AgentChatContext,
    ownerUserId: string,
  ): Promise<AcceptanceThread> {
    return this.prisma.agentThread.findFirstOrThrow({
      select: {
        brandId: true,
        contextVersion: true,
        status: true,
        source: true,
      },
      where: {
        id: threadId,
        isDeleted: false,
        organizationId: context.organizationId,
        userId: ownerUserId,
      },
    });
  }

  private async createThread(
    threadId: string,
    request: AgentChatRequest,
    context: AgentChatContext,
    preparedScope: Awaited<
      ReturnType<AgentScopeContextService['prepareForTurn']>
    >,
  ): Promise<AcceptanceThread> {
    const mode =
      request.agentMode ?? (await this.resolveDefaultAgentMode(context.userId));
    const createData = {
      ...preparedScope.initialScopeFields,
      ...buildModelChoicesConfig(request.modelChoices),
      id: threadId,
      mode,
      organizationId: context.organizationId,
      source: request.source ?? 'agent',
      status: AgentThreadStatus.ACTIVE,
      title: request.content.trim().slice(0, 120) || 'New thread',
      userId: context.userId,
    } satisfies Prisma.AgentThreadUncheckedCreateInput;
    // Insert-if-absent as one statement (ON CONFLICT DO NOTHING). An upsert
    // keyed on `id` plus other filters is not a single statement: two sends of
    // one request both miss the row, and the second insert fails.
    await this.prisma.agentThread.createMany({
      data: [createData],
      skipDuplicates: true,
    });
    const thread = await this.prisma.agentThread.findFirst({
      select: { brandId: true, contextVersion: true, status: true },
      where: scopedWhere(context.organizationId, { id: threadId }),
    });
    if (!thread) {
      // The id is taken by a deleted thread or one of another organization.
      throw new ConflictException('Agent thread id is already in use');
    }
    return thread;
  }
}
