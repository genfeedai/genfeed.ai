import { createHash } from 'node:crypto';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import { assertApiKeyAgentPublishingScope } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import type { ThreadUiActionExecutionParams } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action.types';
import { AgentOrchestratorUiActionFinalizerService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-finalizer.service';
import { approvedImageMessage } from '@api/services/agent-orchestrator/tools/agent-image-generation-result';
import { AgentPublishApprovalService } from '@api/services/agent-orchestrator/tools/agent-publish-approval.service';
import { AgentToolExecutorService } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { describeToolFailure } from '@api/services/agent-orchestrator/tools/agent-tool-failure.util';
import {
  buildMutationApprovalCard,
  humanize,
} from '@api/services/agent-orchestrator/tools/mutation-approval-card';
import { buildApprovedMutationOutcome } from '@api/services/agent-orchestrator/tools/mutation-approval-outcome';
import { APPROVAL_PENDING_RESULT_SUMMARY } from '@api/services/agent-orchestrator/utils/agent-terminal-tool-result.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type CuratedActionName,
  canStartPublishing,
  getToolByName,
  getVisualMediaGenerationType,
  isCuratedActionName,
} from '@genfeedai/actions';
import { buildLogicalWriteKey } from '@genfeedai/actions/server';
import {
  type AgentToolResult,
  type AgentUiAction,
  type AgentUiActionOf,
  readAgentMutationApprovalData,
} from '@genfeedai/contracts/interfaces';
import { type McpApproval, type Prisma, toPrismaJson } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';

interface PersistedMutationProposal {
  actions: unknown[];
  data: Record<string, unknown>;
  messageId: string;
  metadata: Record<string, unknown>;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

@Traced()
@Injectable()
export class AgentOrchestratorUiActionMutationService {
  constructor(
    private readonly approvals: McpApprovalsService,
    private readonly messages: AgentMessagesService,
    private readonly executor: AgentToolExecutorService,
    private readonly finalizer: AgentOrchestratorUiActionFinalizerService,
    private readonly prisma: PrismaService,
    private readonly publishApproval: AgentPublishApprovalService,
  ) {}

  async execute(
    action: 'confirm_mutation' | 'decline_mutation' | 'reprepare_mutation',
    params: ThreadUiActionExecutionParams,
  ) {
    const { payload, context, threadId } = params;
    if (
      !payload ||
      Object.keys(payload).some(
        (key) => !['approvalId', 'sourceActionId'].includes(key),
      ) ||
      typeof payload.approvalId !== 'string' ||
      typeof payload.sourceActionId !== 'string' ||
      payload.sourceActionId !== `mutation-approval:${payload.approvalId}`
    ) {
      throw new BadRequestException(
        'Approval requires only the original approvalId and sourceActionId.',
      );
    }
    const approvalId = payload.approvalId;
    const sourceActionId = payload.sourceActionId;
    const approval = await this.approvals.findOwned(
      approvalId,
      context.organizationId,
    );
    const args = record(approval.arguments);
    if (
      approval.isDeleted ||
      approval.userId !== context.userId ||
      approval.organizationId !== context.organizationId
    ) {
      throw new BadRequestException(
        'Approval does not belong to this user and thread.',
      );
    }
    const proposals = await this.loadProposals(
      params,
      sourceActionId,
      approvalId,
    );
    const proposal = proposals[0];
    const scope = context.scope;
    if (
      !scope ||
      proposals.some(
        (copy) =>
          copy.data.scopeVersion !== scope.contextVersion ||
          (copy.data.brandId ?? null) !== (scope.brandId ?? null),
      )
    ) {
      throw new ConflictException(
        'This approval is stale. Prepare the action again in the current brand context.',
      );
    }
    if (
      approval.idempotencyKey !==
      buildLogicalWriteKey({
        arguments: args,
        organizationId: context.organizationId,
        userId: context.userId,
        threadId,
        scope,
        toolName: approval.toolName,
      })
    ) {
      throw new BadRequestException(
        'Approval does not belong to this user and thread. Prepare the action again in the current scope.',
      );
    }
    if (!getToolByName(approval.toolName)?.surfaces.agent) {
      throw new ConflictException('This action is no longer available.');
    }
    if (action === 'reprepare_mutation') {
      return this.reprepareMutation(approval, args, params);
    }
    if (
      approval.status === 'PENDING' &&
      (!Number.isFinite(Date.parse(String(proposal.data.expiresAt))) ||
        Date.parse(String(proposal.data.expiresAt)) <= Date.now())
    ) {
      throw new ConflictException(
        'This approval expired. Prepare the action again.',
      );
    }
    if (approval.status === 'DECLINED' && action === 'confirm_mutation') {
      throw new ConflictException(
        'This action was declined. Prepare a new action to continue.',
      );
    }
    if (approval.status === 'APPROVED' && action === 'decline_mutation') {
      throw new ConflictException('This action was already approved.');
    }
    if (action === 'confirm_mutation') {
      assertApiKeyAgentPublishingScope(
        context.apiKeyContext ?? {},
        approval.toolName,
        args,
      );
    }
    const status = action === 'confirm_mutation' ? 'approved' : 'declined';
    const admittedCard = await this.updateProposalCards(
      sourceActionId,
      status,
      undefined,
      params,
      approval,
    );
    const result: AgentToolResult =
      status === 'approved'
        ? await this.executeApprovedMutation(approval, args, params, scope)
        : { creditsUsed: 0, success: true };
    const resolvedCard =
      status === 'declined'
        ? admittedCard
        : await this.updateProposalCards(
            sourceActionId,
            status,
            result,
            params,
          );
    return this.finalizeMutationResult(
      params,
      approvalId,
      approval.toolName,
      status,
      result,
      resolvedCard,
      args,
    );
  }

  private async reprepareMutation(
    approval: McpApproval,
    args: Record<string, unknown>,
    params: ThreadUiActionExecutionParams,
  ) {
    if (approval.status !== 'PENDING') {
      throw new ConflictException(
        'This action was already resolved. Ask for a new preview.',
      );
    }
    // A refreshed card says again which run it approves. A workflow that
    // changed since is still refused when the new card is confirmed.
    const toolName = approval.toolName;
    const requirement =
      isCuratedActionName(toolName) && canStartPublishing(toolName)
        ? await this.publishApproval.resolve(toolName, args, {
            brandId: params.context.scope?.brandId,
            organizationId: params.context.organizationId,
          })
        : null;
    const refreshed = await this.prisma.$transaction(async (transaction) => {
      const scope = await this.lockProposalThread(transaction, params, true);
      const messages = await transaction.agentMessage.findMany({
        where: {
          threadId: params.threadId,
          organizationId: params.context.organizationId,
          isDeleted: false,
          role: 'assistant',
        },
        select: { id: true, metadata: true },
      });
      const sourceActionId = `mutation-approval:${approval.id}`;
      const copies = messages.flatMap((message) => {
        const metadata = record(message.metadata);
        const actions = Array.isArray(metadata.uiActions)
          ? metadata.uiActions
          : [];
        return actions.filter(
          (candidate) => record(candidate).id === sourceActionId,
        );
      });
      if (!copies.length)
        throw new ConflictException('The approval card is unavailable.');
      let hasExpiredCopy = false;
      for (const candidate of copies) {
        const card = record(candidate);
        const data = record(card.data);
        if (
          card.type !== 'mutation_approval_card' ||
          data.approvalId !== approval.id ||
          data.sourceActionId !== sourceActionId ||
          data.status !== 'pending' ||
          data.scopeVersion !== scope.contextVersion ||
          (data.brandId ?? null) !== (scope.brandId ?? null)
        ) {
          throw new ConflictException(
            'The original approval or scope changed. Ask for a new preview.',
          );
        }
        const expiresAt = Date.parse(String(data.expiresAt));
        hasExpiredCopy ||=
          !Number.isFinite(expiresAt) || expiresAt <= Date.now();
      }
      if (!hasExpiredCopy)
        throw new ConflictException(
          'This approval has not expired. Review the current preview.',
        );
      const replacement = await this.approvals.replacePending(
        approval,
        transaction,
      );
      const card = buildMutationApprovalCard(
        replacement.id,
        approval.toolName,
        args,
        {
          organizationId: params.context.organizationId,
          userId: params.context.userId,
          threadId: params.threadId,
          brandId: scope.brandId,
          validatedScope: scope,
          hostSupportsApproval: true,
        },
        undefined,
        requirement?.run,
      );
      card.data = { ...card.data, replacesSourceActionId: sourceActionId };
      for (const message of messages) {
        const metadata = record(message.metadata);
        const actions = Array.isArray(metadata.uiActions)
          ? metadata.uiActions
          : [];
        if (
          !actions.some((candidate) => record(candidate).id === sourceActionId)
        )
          continue;
        const patched = await transaction.agentMessage.updateMany({
          where: {
            id: message.id,
            threadId: params.threadId,
            organizationId: params.context.organizationId,
            isDeleted: false,
          },
          data: {
            metadata: toPrismaJson({
              ...metadata,
              uiActions: actions.map((candidate) =>
                record(candidate).id === sourceActionId ? card : candidate,
              ),
            }),
          },
        });
        if (patched.count !== 1)
          throw new ConflictException(
            'Unable to update the original approval card. Retry this action.',
          );
      }
      return card;
    });
    return this.finalizer.finalizeStructuredAssistantTurn({
      content:
        'Fresh preview prepared. Review it and approve before the action runs.',
      context: params.context,
      model: params.model,
      threadId: params.threadId,
      eventIdempotencyKey: `mutation-preview:${approval.id}`,
      result: { success: true, creditsUsed: 0, nextActions: [refreshed] },
      toolCalls: [],
    });
  }

  private async executeApprovedMutation(
    approval: McpApproval,
    args: Record<string, unknown>,
    params: ThreadUiActionExecutionParams,
    scope: NonNullable<ThreadUiActionExecutionParams['context']['scope']>,
  ): Promise<AgentToolResult> {
    const { context, threadId } = params;
    try {
      const isImage =
        getVisualMediaGenerationType(approval.toolName, args) === 'image';
      const result = await this.executor.executeTool(
        approval.toolName as CuratedActionName,
        args,
        {
          apiKeyContext: context.apiKeyContext,
          initiatingPrincipal: context.initiatingPrincipal,
          approvedApprovalId: approval.id,
          ...(isImage
            ? { sourceActionId: `mutation-approval:${approval.id}` }
            : {}),
          brandId: scope.brandId,
          hostSupportsApproval: true,
          organizationId: context.organizationId,
          userId: context.userId,
          threadId,
          validatedScope: scope,
          runId: context.executionId,
          generationPriority: context.generationPriority,
        },
      );
      if (isImage && result.success && !approvedImageMessage(result))
        return {
          success: false,
          creditsUsed: result.creditsUsed,
          error: 'The approved image has no verified Library result.',
        };
      return result;
    } catch (error: unknown) {
      await this.updateProposalCards(
        `mutation-approval:${approval.id}`,
        'approved',
        {
          success: false,
          creditsUsed: 0,
          error:
            error instanceof Error
              ? describeToolFailure(error)
              : 'Approved action execution failed.',
        },
        params,
      );
      throw error;
    }
  }

  private finalizeMutationResult(
    params: ThreadUiActionExecutionParams,
    approvalId: string,
    toolName: string,
    status: 'approved' | 'declined',
    result: AgentToolResult,
    resolvedCard: AgentUiAction,
    args: Record<string, unknown>,
  ) {
    const { context, threadId } = params;
    const outcome =
      status === 'approved'
        ? buildApprovedMutationOutcome(toolName, args, result)
        : null;
    const digest = createHash('sha256')
      .update(
        [
          context.organizationId,
          context.userId,
          threadId,
          approvalId,
          status,
        ].join('\u001f'),
      )
      .digest('hex');
    const messageId = [
      digest.slice(0, 8),
      digest.slice(8, 12),
      `5${digest.slice(13, 16)}`,
      `a${digest.slice(17, 20)}`,
      digest.slice(20, 32),
    ].join('-');
    return this.finalizer.finalizeStructuredAssistantTurn({
      content:
        status === 'declined'
          ? 'Action declined. Nothing was executed.'
          : result.success
            ? ((getVisualMediaGenerationType(toolName, args) === 'image'
                ? approvedImageMessage(result)
                : undefined) ??
              outcome?.content ??
              'Approved action completed.')
            : `Approved action failed: ${result.error ?? 'Please retry later.'}`,
      context,
      messageId,
      model: params.model,
      resolvedSourceActionId: resolvedCard.id,
      result: {
        ...result,
        nextActions: [
          resolvedCard,
          ...(outcome?.nextActions ?? []),
          ...(result.nextActions ?? []),
        ],
      },
      threadId,
      eventIdempotencyKey: `mutation-result:${approvalId}:${status}`,
      toolCalls:
        status === 'approved'
          ? [
              {
                toolName: toolName,
                creditsUsed: result.creditsUsed,
                durationMs: 0,
                status: result.success ? 'completed' : 'failed',
                error: result.error,
              },
            ]
          : [],
    });
  }

  private async lockProposalThread(
    transaction: Prisma.TransactionClient,
    params: ThreadUiActionExecutionParams,
    admission: boolean,
  ) {
    const { context, threadId } = params;
    const scope = context.scope;
    const key = JSON.stringify([
      'agent-generation-decision',
      context.organizationId,
      context.userId,
      threadId,
    ]);
    await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
    await transaction.$queryRaw`SELECT "id" FROM "agent_threads"
    WHERE "id" = ${threadId} AND "organizationId" = ${context.organizationId}
      AND "userId" = ${context.userId} AND "isDeleted" = false
    FOR UPDATE`;
    const thread = await transaction.agentThread.findFirst({
      where: {
        id: threadId,
        organizationId: context.organizationId,
        userId: context.userId,
        isDeleted: false,
        status: admission ? 'active' : undefined,
      },
      select: { brandId: true, contextVersion: true },
    });
    if (
      !thread ||
      !scope ||
      (admission &&
        (thread.contextVersion !== scope.contextVersion ||
          (thread.brandId ?? null) !== (scope.brandId ?? null)))
    ) {
      throw new ConflictException(
        'The active approval thread or scope is unavailable.',
      );
    }
    return scope;
  }

  private async updateProposalCards(
    sourceActionId: string,
    status: 'approved' | 'declined',
    result: AgentToolResult | undefined,
    params: ThreadUiActionExecutionParams,
    approval?: McpApproval,
  ): Promise<AgentUiAction> {
    const { context, threadId } = params;
    return this.prisma.$transaction(async (transaction) => {
      const scope = await this.lockProposalThread(
        transaction,
        params,
        Boolean(approval),
      );
      const messages = await transaction.agentMessage.findMany({
        where: {
          threadId,
          organizationId: context.organizationId,
          isDeleted: false,
          role: 'assistant',
        },
        select: { id: true, metadata: true, toolCalls: true },
      });
      let resolvedCard: AgentUiAction | undefined;
      const updates: (Pick<
        PersistedMutationProposal,
        'messageId' | 'metadata'
      > & { toolCalls?: unknown })[] = [];
      for (const message of messages) {
        const metadata = record(message.metadata);
        const currentActions = Array.isArray(metadata.uiActions)
          ? metadata.uiActions
          : [];
        let hasChanges = false;
        const actions = currentActions.map((candidate) => {
          const card = record(candidate);
          if (card.id !== sourceActionId) return candidate;
          const resolved = this.resolveProposalCard(
            card,
            sourceActionId,
            status,
            result,
            params,
            scope,
            approval,
          );
          hasChanges = true;
          resolvedCard ??= resolved;
          return resolved;
        });
        if (!hasChanges) continue;
        updates.push({
          messageId: message.id,
          metadata: { ...metadata, uiActions: actions },
          toolCalls: settleApprovalToolCall(
            message.toolCalls,
            String(
              record(
                actions.find((action) => record(action).id === sourceActionId),
              ).title,
            ),
            status,
            result,
          ),
        });
      }
      if (!resolvedCard)
        throw new ConflictException('The approval card is unavailable.');
      if (approval?.status === 'PENDING') {
        await this.approvals.resolve(
          approval.id,
          context.organizationId,
          status === 'approved' ? 'approve' : 'decline',
          undefined,
          context.apiKeyContext,
          transaction,
        );
      }
      for (const update of updates) {
        const patched = await transaction.agentMessage.updateMany({
          where: {
            id: update.messageId,
            threadId,
            organizationId: context.organizationId,
            isDeleted: false,
          },
          data: {
            metadata: toPrismaJson(update.metadata),
            ...(update.toolCalls === undefined
              ? {}
              : { toolCalls: toPrismaJson(update.toolCalls) }),
          },
        });
        if (patched.count !== 1) {
          throw new ConflictException(
            'Unable to update the original approval card. Retry this action.',
          );
        }
      }
      return resolvedCard;
    });
  }

  private resolveProposalCard(
    card: Record<string, unknown>,
    sourceActionId: string,
    status: 'approved' | 'declined',
    result: AgentToolResult | undefined,
    params: ThreadUiActionExecutionParams,
    scope: Awaited<ReturnType<typeof this.lockProposalThread>>,
    approval?: McpApproval,
  ): AgentUiActionOf<'mutation_approval_card'> {
    const data = readAgentMutationApprovalData(card.data);
    if (
      card.type !== 'mutation_approval_card' ||
      !data ||
      data.approvalId !== params.payload?.approvalId ||
      data.sourceActionId !== sourceActionId
    ) {
      throw new BadRequestException(
        'The original card does not match this approval.',
      );
    }
    if (
      data.scopeVersion !== scope.contextVersion ||
      (data.brandId ?? null) !== (scope.brandId ?? null)
    ) {
      throw new ConflictException(
        'This approval is stale. Prepare the action again in the current brand context.',
      );
    }
    if (
      (data.status === 'declined' && status === 'approved') ||
      (data.status === 'approved' && status === 'declined')
    ) {
      throw new ConflictException(
        'This approval already has the opposite consent.',
      );
    }
    if (
      approval?.status === 'PENDING' &&
      (!Number.isFinite(Date.parse(data.expiresAt)) ||
        Date.parse(data.expiresAt) <= Date.now())
    ) {
      throw new ConflictException(
        'This approval expired. Prepare the action again.',
      );
    }
    return {
      ...card,
      id: sourceActionId,
      type: 'mutation_approval_card',
      title: typeof card.title === 'string' ? card.title : 'Review action',
      ctas: [],
      requiresConfirmation: false,
      data: {
        ...data,
        status,
        executionStatus:
          status === 'declined'
            ? 'cancelled'
            : result
              ? result.success
                ? result.data?.kind === 'image' &&
                  result.data.status === 'processing'
                  ? 'running'
                  : 'completed'
                : 'failed'
              : (data.executionStatus ?? 'running'),
        ...(result?.success
          ? { error: undefined }
          : result?.error !== undefined
            ? { error: result.error }
            : {}),
      },
    };
  }

  private async loadProposals(
    params: ThreadUiActionExecutionParams,
    sourceActionId: string,
    approvalId: string,
  ) {
    const proposals: PersistedMutationProposal[] = [];
    for (let page = 1; page <= 50; page++) {
      const messages = await this.messages.getMessagesByRoom(
        params.threadId,
        params.context.organizationId,
        { limit: 100, page },
      );
      for (const message of messages) {
        if (String(message.role).toLowerCase() !== 'assistant') continue;
        const metadata = record(message.metadata);
        const actions = Array.isArray(metadata.uiActions)
          ? metadata.uiActions
          : [];
        const card = actions
          .map(record)
          .find((candidate) => candidate.id === sourceActionId);
        if (!card) continue;
        const data = record(card.data);
        if (
          card.type !== 'mutation_approval_card' ||
          data.approvalId !== approvalId ||
          data.sourceActionId !== sourceActionId
        ) {
          throw new BadRequestException(
            'The original card does not match this approval.',
          );
        }
        proposals.push({
          actions,
          data,
          messageId: String(message.id),
          metadata,
        });
      }
      if (messages.length < 100) break;
    }
    if (!proposals.length)
      throw new BadRequestException(
        'The original approval card was not found in this thread.',
      );
    return proposals;
  }
}

const APPROVAL_RUNNING_RESULT_SUMMARY = 'Approved, running';

/**
 * The tool call that produced a proposal card was saved as "Waiting for your
 * approval". Once the user decides, it says the action runs, and then reports
 * the outcome, so the transcript does not contradict the card next to it.
 * Returns undefined when there is nothing to change.
 */
function settleApprovalToolCall(
  toolCalls: unknown,
  cardTitle: string,
  status: 'approved' | 'declined',
  result: AgentToolResult | undefined,
): unknown {
  if (!Array.isArray(toolCalls)) return undefined;
  const expected = result
    ? APPROVAL_RUNNING_RESULT_SUMMARY
    : APPROVAL_PENDING_RESULT_SUMMARY;
  const index = toolCalls.findIndex(
    (candidate) =>
      record(record(candidate).result).summary === expected &&
      humanize(String(record(candidate).toolName)) === cardTitle,
  );
  if (index < 0) return undefined;
  const summary =
    status === 'declined'
      ? 'Declined'
      : !result
        ? APPROVAL_RUNNING_RESULT_SUMMARY
        : result.success
          ? (approvedImageMessage(result) ?? 'Approved and completed')
          : (result.error ?? 'Approved, but it failed');
  return toolCalls.map((candidate, position) =>
    position === index
      ? { ...record(candidate), result: { summary } }
      : candidate,
  );
}
