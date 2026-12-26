import { randomUUID } from 'node:crypto';
import {
  findSameAccountWhere,
  resolveCurrentCredentialId,
} from '@api/collections/credentials/utils/same-account.util';
import type {
  SocialConversationDocument,
  SocialMessage,
  SocialMessageDocument,
} from '@api/collections/social-inbox/schemas/social-inbox.schema';
import { releaseSyncedCopy } from '@api/collections/social-inbox/services/comments/upsert-comment';
import {
  clamp,
  readAvailability,
  sanitizeBody,
} from '@api/collections/social-inbox/services/social-inbox.helpers';
import type {
  OutboundAction,
  OutboundMessageType,
  OutboundPublishResult,
  OutboundReservation,
  SocialActionInput,
  SocialConversationPatch,
  SocialInboxScope,
  SocialWorkflowReplyInput,
  SocialWorkflowReplyResult,
} from '@api/collections/social-inbox/services/social-inbox.types';
import {
  buildActionProvenance,
  buildConversationUpdate,
  readOutboundState,
  requireOutboundString,
  type SocialInboxOutboundWorkflowState,
  toOutboundOrigin,
  toOutboundScope,
  toSocialActionInput,
} from '@api/collections/social-inbox/services/social-inbox-action-state.util';
import {
  fillCommenterName,
  hasCommenterNamePlaceholder,
  readCommenterName,
} from '@api/collections/social-inbox/services/social-inbox-commenter-name.util';
import { SocialInboxDmSenderService } from '@api/collections/social-inbox/services/social-inbox-dm-sender.service';
import { assertOutboundSendAllowed } from '@api/collections/social-inbox/services/social-inbox-outbound-guard.util';
import {
  buildSocialInboxOutboundWorkflowDefinition,
  SOCIAL_INBOX_OUTBOUND_ACTION_IDS,
} from '@api/collections/social-inbox/services/social-inbox-outbound-workflow-definition';
import { SocialInboxQueryService } from '@api/collections/social-inbox/services/social-inbox-query.service';
import { SocialInboxReadStateService } from '@api/collections/social-inbox/services/social-inbox-read-state.service';
import { SocialInboxRealtimeService } from '@api/collections/social-inbox/services/social-inbox-realtime.service';
import { SocialInboxReplySenderService } from '@api/collections/social-inbox/services/social-inbox-reply-sender.service';
import {
  buildAnsweredCommenterFilter,
  readWorkflowDraftReason,
} from '@api/collections/social-inbox/services/social-inbox-workflow-reply.util';
import {
  type SystemWorkflowActionRequest,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { scopedWhere } from '@api/index';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { findOrThrow } from '@api/shared/utils/find-or-throw/find-or-throw.util';
import {
  type SocialMessageOrigin,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';

/** Long enough to cover one provider call; released as soon as the reply settles. */
const WORKFLOW_REPLY_CLAIM_TTL_SECONDS = 120;

export type { SocialInboxOutboundWorkflowState } from '@api/collections/social-inbox/services/social-inbox-action-state.util';

@Traced()
@Injectable()
export class SocialInboxActionService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queryService: SocialInboxQueryService,
    private readonly readStateService: SocialInboxReadStateService,
    private readonly realtimeService: SocialInboxRealtimeService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly dmSender: SocialInboxDmSenderService,
    private readonly replySender: SocialInboxReplySenderService,
    private readonly cacheService: CacheService,
  ) {}

  onModuleInit(): void {
    this.systemWorkflowRunner.registerWorkflow(
      buildSocialInboxOutboundWorkflowDefinition('reply'),
    );
    this.systemWorkflowRunner.registerWorkflow(
      buildSocialInboxOutboundWorkflowDefinition('dm'),
    );
    this.systemWorkflowRunner.registerAction(
      SOCIAL_INBOX_OUTBOUND_ACTION_IDS.RESERVE,
      (request) => this.reserveOutboundActionNode(request),
    );
    this.systemWorkflowRunner.registerAction(
      SOCIAL_INBOX_OUTBOUND_ACTION_IDS.PROVIDER,
      (request) => this.executeOutboundProviderAction(request),
    );
    this.systemWorkflowRunner.registerAction(
      SOCIAL_INBOX_OUTBOUND_ACTION_IDS.FINALIZE,
      (request) => this.finalizeOutboundActionNode(request),
    );
  }

  async createDraft(
    scope: SocialInboxScope,
    conversationId: string,
    input: SocialActionInput,
  ): Promise<SocialMessageDocument> {
    const conversation = await this.queryService.getConversation(
      scope,
      conversationId,
    );
    const body = sanitizeBody(input.text);
    const existing = await this.findIdempotentDraft(
      scope,
      conversation,
      input,
      body,
    );
    if (existing) {
      return existing;
    }

    let message: Awaited<ReturnType<typeof this.prisma.socialMessage.create>>;
    try {
      message = await this.prisma.socialMessage.create({
        data: {
          actionProvenance: buildActionProvenance({
            action: 'draft',
            conversation,
            input,
            scope,
            status: 'draft',
          }) as Prisma.InputJsonValue,
          body,
          brandId: conversation.brandId,
          conversationId: conversation.id,
          credentialId: conversation.credentialId,
          direction: 'outbound',
          idempotencyKey: input.idempotencyKey,
          messageType: input.messageType === 'dm' ? 'dm' : 'reply',
          origin: toOutboundOrigin(input.workflowRunId),
          metadata: {
            draftRecipientId: input.recipientId,
          } as Prisma.InputJsonValue,
          organizationId: conversation.organizationId,
          platform: conversation.platform,
          postId: conversation.postId,
          status: 'draft',
          userId: scope.userId,
          workflowRunId: input.workflowRunId,
        },
      });
    } catch (error: unknown) {
      if (
        !input.idempotencyKey ||
        (error as { code?: string })?.code !== 'P2002'
      ) {
        throw error;
      }

      const winner = await this.findIdempotentDraft(
        scope,
        conversation,
        input,
        body,
      );
      if (!winner) {
        throw error;
      }
      return winner;
    }

    await this.prisma.socialConversation.update({
      data: {
        automationState: 'drafted',
        latestMessageAt: message.createdAt,
        latestMessageText: clamp(body, 500),
        needsReview: true,
        updatedAt: new Date(),
      },
      where: scopedWhere(conversation.organizationId, {
        id: conversation.id,
      }),
    });

    await this.realtimeService.emit(
      conversation.organizationId,
      conversation.id,
      'message-created',
    );

    return message;
  }

  async approveDraft(
    scope: SocialInboxScope,
    conversationId: string,
    messageId: string,
  ): Promise<SocialMessageDocument> {
    const draft = await this.getDraftMessage(scope, conversationId, messageId);
    const draftMetadata = readRecord(draft.metadata);
    const recipientId =
      typeof draftMetadata.draftRecipientId === 'string'
        ? draftMetadata.draftRecipientId
        : undefined;
    const input: SocialActionInput = {
      idempotencyKey: `draft:${draft.id}:approve`,
      ...(recipientId === undefined ? {} : { recipientId }),
      text: draft.body,
      ...(draft.workflowRunId ? { workflowRunId: draft.workflowRunId } : {}),
    };

    const sent =
      draft.messageType === 'dm'
        ? await this.sendDm(scope, conversationId, input)
        : await this.postReply(scope, conversationId, input);

    await this.prisma.socialMessage.update({
      data: {
        actionProvenance: {
          ...readRecord(draft.actionProvenance),
          approvedAt: new Date().toISOString(),
          approvedBy: scope.userId,
          approvedMessageId: sent.id,
        } as Prisma.InputJsonValue,
        status: 'approved',
      },
      where: scopedWhere(draft.organizationId, { id: draft.id }),
    });

    await this.realtimeService.emit(
      draft.organizationId,
      conversationId,
      'message-updated',
    );

    return sent;
  }

  async rejectDraft(
    scope: SocialInboxScope,
    conversationId: string,
    messageId: string,
    reason?: string,
  ): Promise<SocialMessageDocument> {
    const draft = await this.getDraftMessage(scope, conversationId, messageId);
    const rejected = await this.prisma.socialMessage.update({
      data: {
        actionProvenance: {
          ...readRecord(draft.actionProvenance),
          rejectedAt: new Date().toISOString(),
          rejectedBy: scope.userId,
        } as Prisma.InputJsonValue,
        failureReason: clamp(reason, 1000),
        status: 'rejected',
      },
      where: scopedWhere(draft.organizationId, { id: draft.id }),
    });

    await this.prisma.socialConversation.update({
      data: {
        automationState: 'manual',
        needsReview: false,
        updatedAt: new Date(),
      },
      where: scopedWhere(draft.organizationId, { id: conversationId }),
    });

    await this.realtimeService.emit(
      draft.organizationId,
      conversationId,
      'message-updated',
    );

    return rejected;
  }

  async postReply(
    scope: SocialInboxScope,
    conversationId: string,
    input: SocialActionInput,
  ): Promise<SocialMessageDocument> {
    return this.runOutboundWorkflow('reply', scope, conversationId, input);
  }

  async sendDm(
    scope: SocialInboxScope,
    conversationId: string,
    input: SocialActionInput,
  ): Promise<SocialMessageDocument> {
    if (!hasCommenterNamePlaceholder(input.text)) {
      return this.runOutboundWorkflow('dm', scope, conversationId, input);
    }
    const conversation = await this.queryService.getConversation(
      scope,
      conversationId,
    );
    return this.runOutboundWorkflow('dm', scope, conversationId, {
      ...input,
      text: fillCommenterName(input.text, readCommenterName(conversation)),
    });
  }

  /**
   * Answer a comment from a workflow's Post Reply step. A commenter gets one
   * automated reply per post: their later comments on it are skipped. With
   * Auto-send off, and always on YouTube, the reply waits in the Inbox as a
   * draft for a member to approve.
   */
  async postWorkflowReply(
    scope: SocialInboxScope,
    conversationId: string,
    input: SocialWorkflowReplyInput,
  ): Promise<SocialWorkflowReplyResult> {
    const conversation = await this.queryService.getConversation(
      scope,
      conversationId,
    );
    // Two comments from one person can land in the same sweep; the claim keeps
    // their check-then-send from racing. Without Redis the row check still runs.
    const claimKey = this.cacheService.generateKey(
      'social-inbox:workflow-reply',
      conversation.organizationId,
      conversation.platform,
      conversation.brandId ?? 'none',
      conversation.accountExternalId ?? conversation.credentialId ?? 'none',
      conversation.sourceContentId ?? 'none',
      conversation.participantExternalId ?? `conversation-${conversation.id}`,
    );
    const token = randomUUID();
    const claim = await this.cacheService.acquireOwnedClaim(
      claimKey,
      token,
      WORKFLOW_REPLY_CLAIM_TTL_SECONDS,
    );
    if (claim === 'duplicate') {
      return { reason: 'reply_in_progress', status: 'skipped' };
    }

    try {
      if (await this.hasAnsweredCommenter(conversation, input.idempotencyKey)) {
        return { reason: 'already_replied', status: 'skipped' };
      }

      const actionInput: SocialActionInput = {
        messageType: 'reply',
        text: fillCommenterName(input.text, readCommenterName(conversation)),
        ...(input.idempotencyKey
          ? { idempotencyKey: input.idempotencyKey }
          : {}),
        ...(input.workflowRunId ? { workflowRunId: input.workflowRunId } : {}),
      };
      const draftReason = readWorkflowDraftReason(conversation, input);
      if (draftReason) {
        const draft = await this.createDraft(
          scope,
          conversationId,
          actionInput,
        );
        return { message: draft, reason: draftReason, status: 'drafted' };
      }

      const sent = await this.runOutboundWorkflow(
        'reply',
        scope,
        conversationId,
        actionInput,
      );
      return { message: sent, status: 'sent' };
    } finally {
      if (claim === 'claimed') {
        await this.cacheService.releaseOwnedClaim(claimKey, token);
      }
    }
  }

  async updateConversation(
    scope: SocialInboxScope,
    conversationId: string,
    patch: SocialConversationPatch,
  ): Promise<SocialConversationDocument> {
    const conversation = await this.queryService.getConversation(
      scope,
      conversationId,
    );

    const { data, isReadThrough } = buildConversationUpdate(patch);

    const updated = await this.prisma.socialConversation.update({
      data,
      where: scopedWhere(scope.organizationId, { id: conversationId }),
    });

    // Shared with mark-read (markReadThrough), which emits its own update.
    if (isReadThrough && updated.unreadCount > 0) {
      return this.readStateService.markReadThrough(
        scope,
        updated,
        conversation.inboundSequence,
      );
    }

    await this.realtimeService.emit(
      updated.organizationId,
      updated.id,
      'conversation-updated',
    );

    return updated;
  }

  /**
   * Whether a workflow already answered this commenter on this post. A retry
   * of the same step (same idempotency key) does not count, so it can finish
   * what it started.
   */
  private async hasAnsweredCommenter(
    conversation: SocialConversationDocument,
    idempotencyKey: string | undefined,
  ): Promise<boolean> {
    // A step's own row is the only one that can share its key, so two rows
    // settle it.
    const replies = await this.prisma.socialMessage.findMany({
      select: { idempotencyKey: true },
      take: 2,
      where: scopedWhere(
        conversation.organizationId,
        buildAnsweredCommenterFilter(
          conversation,
          await findSameAccountWhere(
            this.prisma,
            conversation.organizationId,
            conversation.credentialId,
          ),
        ),
      ),
    });
    return replies.some(
      (reply) => !idempotencyKey || reply.idempotencyKey !== idempotencyKey,
    );
  }

  private async runOutboundWorkflow(
    messageType: OutboundMessageType,
    scope: SocialInboxScope,
    conversationId: string,
    input: SocialActionInput,
  ): Promise<SocialMessageDocument> {
    await assertOutboundSendAllowed(this.prisma, {
      conversation: await this.queryService.getConversation(
        scope,
        conversationId,
      ),
      messageType,
      scope,
    });
    const definition = buildSocialInboxOutboundWorkflowDefinition(messageType);
    const { result } =
      await this.systemWorkflowRunner.runWorkflow<SocialInboxOutboundWorkflowState>(
        {
          actionType: definition.canonicalId,
          canonicalId: definition.canonicalId,
          inputValues: {
            request: {
              action: messageType === 'dm' ? 'send_dm' : 'post_reply',
              body: input.text,
              conversationId,
              ...(input.idempotencyKey
                ? { idempotencyKey: input.idempotencyKey }
                : {}),
              messageType,
              organizationId: scope.organizationId,
              ...(input.recipientId ? { recipientId: input.recipientId } : {}),
              ...(scope.userId ? { userId: scope.userId } : {}),
              ...(input.workflowRunId
                ? { workflowRunId: input.workflowRunId }
                : {}),
            },
          },
          organizationId: scope.organizationId,
          source: `SocialInboxActionService.${messageType === 'dm' ? 'sendDm' : 'postReply'}`,
          trigger: WorkflowExecutionTrigger.API,
          userId: scope.userId,
        },
      );

    if (result.error) {
      if (result.errorKind === 'bad-request') {
        throw new BadRequestException(result.error);
      }
      if (result.errorKind === 'conflict') {
        throw new ConflictException(result.error);
      }
      if (result.errorKind === 'bad-gateway') {
        throw new BadGatewayException(result.error);
      }
      throw new Error(result.error);
    }
    const messageId = requireOutboundString(
      result.outboundMessageId,
      'outboundMessageId',
    );
    return findOrThrow(
      this.prisma.socialMessage,
      {
        where: scopedWhere(scope.organizationId, {
          conversationId,
          id: messageId,
        }),
      },
      'Outbound social message',
    );
  }

  private async reserveOutboundActionNode(
    action: SystemWorkflowActionRequest,
  ): Promise<SocialInboxOutboundWorkflowState> {
    const state = readOutboundState(action.input);
    if (state.outcome) return state;
    try {
      const conversation = await this.queryService.getConversation(
        toOutboundScope(state),
        state.conversationId,
      );
      const availability = readAvailability(conversation);
      if (state.messageType === 'dm' && !availability.canSendDm) {
        throw new BadRequestException(
          availability.sendDmReason ?? 'DM is not available',
        );
      }
      if (state.messageType === 'reply' && !availability.canPostReply) {
        throw new BadRequestException(
          availability.postReplyReason ?? 'Reply is not available',
        );
      }
      const workflowState = {
        ...state,
        body: sanitizeBody(state.body),
        workflowRunId: state.workflowRunId ?? action.provenance.executionId,
      };
      const reservation = await this.reserveOutboundAction(
        workflowState.action,
        workflowState.messageType,
        conversation,
        toOutboundScope(workflowState),
        toSocialActionInput(workflowState),
        workflowState.body,
        // Every send runs in a system workflow of its own; only a run named by the
        // caller makes it a workflow's reply.
        toOutboundOrigin(state.workflowRunId),
      );
      return {
        ...workflowState,
        outboundMessageId: reservation.message.id,
        reservationClaimed: reservation.isClaimed,
      };
    } catch (error: unknown) {
      return {
        ...state,
        error: error instanceof Error ? error.message : 'Reservation failed',
        errorKind:
          error instanceof BadRequestException
            ? 'bad-request'
            : error instanceof ConflictException
              ? 'conflict'
              : 'provider',
      };
    }
  }

  private async executeOutboundProviderAction(
    action: SystemWorkflowActionRequest,
  ): Promise<SocialInboxOutboundWorkflowState> {
    const state = readOutboundState(action.input);
    if (state.outcome || state.error || state.reservationClaimed === false) {
      return state;
    }
    try {
      const result =
        state.messageType === 'dm'
          ? await this.executeProviderDmAction(state)
          : await this.executeProviderReplyAction(state);
      return {
        ...state,
        externalMessageId: result.messageId,
        ...('url' in result && typeof result.url === 'string'
          ? { externalUrl: result.url }
          : {}),
        ...('inReplyToId' in result && typeof result.inReplyToId === 'string'
          ? { externalParentMessageId: result.inReplyToId }
          : {}),
      };
    } catch (error: unknown) {
      return {
        ...state,
        error:
          error instanceof Error ? error.message : 'Provider publish failed',
        errorKind:
          error instanceof BadRequestException
            ? 'bad-request'
            : error instanceof BadGatewayException
              ? 'bad-gateway'
              : 'provider',
      };
    }
  }

  private async finalizeOutboundActionNode(
    action: SystemWorkflowActionRequest,
  ): Promise<SocialInboxOutboundWorkflowState> {
    const state = readOutboundState(action.input);
    if (state.outcome) return state;
    if (!state.outboundMessageId) return state;
    const conversation = await this.queryService.getConversation(
      toOutboundScope(state),
      state.conversationId,
    );
    if (state.error) {
      await this.failOutboundAction(
        state.outboundMessageId,
        state.action,
        conversation,
        toOutboundScope(state),
        toSocialActionInput(state),
        state.error,
      );
      return state;
    }
    if (state.reservationClaimed !== false) {
      await this.completeOutboundAction(state, conversation);
      await this.realtimeService.emit(
        state.organizationId,
        state.conversationId,
        'message-created',
      );
    }
    return state;
  }

  /** The conversation, answered through its account's current connection. */
  private async getConversationToAnswer(
    input: SocialInboxOutboundWorkflowState,
  ): Promise<SocialConversationDocument> {
    const conversation = await this.queryService.getConversation(
      { organizationId: input.organizationId },
      input.conversationId,
    );
    return {
      ...conversation,
      credentialId: await resolveCurrentCredentialId(
        this.prisma,
        conversation.organizationId,
        conversation.credentialId,
      ),
    };
  }

  private async executeProviderReplyAction(
    input: SocialInboxOutboundWorkflowState,
  ): Promise<OutboundPublishResult> {
    const conversation = await this.getConversationToAnswer(input);

    return this.replySender.send(conversation, input.body);
  }

  private async executeProviderDmAction(
    input: SocialInboxOutboundWorkflowState,
  ): Promise<{ messageId: string }> {
    const conversation = await this.getConversationToAnswer(input);

    return this.dmSender.send(conversation, input.body, input.recipientId);
  }

  private async completeOutboundAction(
    state: SocialInboxOutboundWorkflowState,
    conversation: SocialConversationDocument,
  ): Promise<string> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // A sync can read the reply back before this runs and take its id.
      if (state.externalMessageId && conversation.brandId) {
        await releaseSyncedCopy(
          tx,
          {
            brandId: conversation.brandId,
            externalMessageId: state.externalMessageId,
            organizationId: state.organizationId,
            platform: conversation.platform,
          },
          requireOutboundString(state.outboundMessageId, 'outboundMessageId'),
        );
      }
      const finalized = await tx.socialMessage.updateMany({
        data: {
          actionProvenance: buildActionProvenance({
            action: state.action,
            conversation,
            input: toSocialActionInput(state),
            scope: toOutboundScope(state),
            status: 'sent',
          }) as Prisma.InputJsonValue,
          externalMessageId: state.externalMessageId,
          ...(state.externalParentMessageId === undefined
            ? {}
            : { externalParentMessageId: state.externalParentMessageId }),
          failureReason: null,
          publishedAt: now,
          sourceUrl: state.externalUrl,
          status: 'sent',
        },
        where: scopedWhere(state.organizationId, {
          conversationId: conversation.id,
          id: state.outboundMessageId,
          status: 'pending',
        }),
      });

      if (finalized.count !== 1) {
        throw new ConflictException('Social action reservation was lost');
      }
    });

    await this.prisma.socialConversation.update({
      data: {
        automationState: state.workflowRunId ? 'automated' : 'manual',
        latestMessageAt: now,
        latestMessageText: clamp(state.body, 500),
        lastOutboundAt: now,
        needsReview: false,
        status: 'open',
        unreadCount: 0,
        updatedAt: now,
      },
      where: scopedWhere(state.organizationId, { id: conversation.id }),
    });

    return requireOutboundString(state.outboundMessageId, 'outboundMessageId');
  }

  private async findIdempotentDraft(
    scope: SocialInboxScope,
    conversation: SocialConversationDocument,
    input: SocialActionInput,
    body: string,
  ): Promise<SocialMessageDocument | null> {
    if (!input.idempotencyKey) {
      return null;
    }

    const existing = await this.prisma.socialMessage.findFirst({
      where: scopedWhere(scope.organizationId, {
        idempotencyKey: input.idempotencyKey,
      }),
    });
    if (!existing) {
      return null;
    }

    const expectedMessageType = input.messageType === 'dm' ? 'dm' : 'reply';
    if (
      existing.body !== body ||
      existing.conversationId !== conversation.id ||
      existing.direction !== 'outbound' ||
      existing.messageType !== expectedMessageType ||
      existing.status !== 'draft'
    ) {
      throw new BadRequestException(
        'Idempotency key is already used by another social action',
      );
    }

    return existing;
  }

  private async reserveOutboundAction(
    action: OutboundAction,
    messageType: OutboundMessageType,
    conversation: SocialConversationDocument,
    scope: SocialInboxScope,
    input: SocialActionInput,
    body: string,
    origin: SocialMessageOrigin,
  ): Promise<OutboundReservation> {
    if (input.idempotencyKey) {
      const existing = await this.prisma.socialMessage.findFirst({
        where: scopedWhere(scope.organizationId, {
          idempotencyKey: input.idempotencyKey,
        }),
      });
      if (existing) {
        return await this.claimExistingOutboundAction(
          existing,
          action,
          messageType,
          conversation,
          scope,
          input,
          body,
        );
      }
    }

    try {
      const created = await this.prisma.socialMessage.create({
        data: {
          actionProvenance: buildActionProvenance({
            action,
            conversation,
            input,
            scope,
            status: 'pending',
          }) as Prisma.InputJsonValue,
          body,
          brandId: conversation.brandId,
          conversationId: conversation.id,
          credentialId: conversation.credentialId,
          direction: 'outbound',
          externalParentMessageId:
            messageType === 'reply' ? conversation.externalParentId : undefined,
          idempotencyKey: input.idempotencyKey,
          messageType,
          organizationId: conversation.organizationId,
          origin,
          platform: conversation.platform,
          postId: conversation.postId,
          sourcePostId: conversation.sourcePostId,
          status: 'pending',
          userId: scope.userId,
          workflowRunId: input.workflowRunId,
        },
      });

      return { isClaimed: true, message: created };
    } catch (error: unknown) {
      if (
        !input.idempotencyKey ||
        (error as { code?: string })?.code !== 'P2002'
      ) {
        throw error;
      }

      const winner = await this.prisma.socialMessage.findFirst({
        where: scopedWhere(scope.organizationId, {
          idempotencyKey: input.idempotencyKey,
        }),
      });
      if (!winner) {
        throw error;
      }

      return await this.claimExistingOutboundAction(
        winner,
        action,
        messageType,
        conversation,
        scope,
        input,
        body,
      );
    }
  }

  private async claimExistingOutboundAction(
    existing: SocialMessage,
    action: OutboundAction,
    messageType: OutboundMessageType,
    conversation: SocialConversationDocument,
    scope: SocialInboxScope,
    input: SocialActionInput,
    body: string,
  ): Promise<OutboundReservation> {
    if (
      existing.conversationId !== conversation.id ||
      existing.messageType !== messageType ||
      existing.body !== body
    ) {
      throw new BadRequestException(
        'Idempotency key is already used by another social action',
      );
    }

    if (existing.status === 'sent') {
      return {
        isClaimed: false,
        message: existing,
      };
    }

    if (existing.status === 'pending') {
      throw new ConflictException('Social action is already in progress');
    }

    if (existing.status !== 'failed') {
      throw new ConflictException(
        `Social action cannot be retried from status ${existing.status}`,
      );
    }

    const claimed = await this.prisma.socialMessage.updateMany({
      data: {
        actionProvenance: buildActionProvenance({
          action,
          conversation,
          input,
          scope,
          status: 'pending',
        }) as Prisma.InputJsonValue,
        failureReason: null,
        status: 'pending',
      },
      where: scopedWhere(scope.organizationId, {
        conversationId: conversation.id,
        id: existing.id,
        status: 'failed',
      }),
    });

    if (claimed.count !== 1) {
      const current = await this.prisma.socialMessage.findFirst({
        where: scopedWhere(scope.organizationId, {
          conversationId: conversation.id,
          id: existing.id,
        }),
      });
      if (current?.status === 'sent') {
        return {
          isClaimed: false,
          message: current,
        };
      }
      throw new ConflictException('Social action retry is already in progress');
    }

    const reservation = await this.prisma.socialMessage.findFirst({
      where: scopedWhere(scope.organizationId, {
        conversationId: conversation.id,
        id: existing.id,
        status: 'pending',
      }),
    });
    if (!reservation) {
      throw new ConflictException('Social action reservation was not found');
    }

    return {
      isClaimed: true,
      message: reservation,
    };
  }

  private async failOutboundAction(
    messageId: string,
    action: OutboundAction,
    conversation: SocialConversationDocument,
    scope: SocialInboxScope,
    input: SocialActionInput,
    error: unknown,
  ): Promise<void> {
    const reason = clamp(
      error instanceof Error ? error.message : String(error),
      1000,
    );

    await this.prisma.socialMessage.updateMany({
      data: {
        actionProvenance: buildActionProvenance({
          action,
          conversation,
          input,
          scope,
          status: 'failed',
        }) as Prisma.InputJsonValue,
        failureReason: reason ?? 'Provider publish failed',
        status: 'failed',
      },
      where: scopedWhere(scope.organizationId, {
        conversationId: conversation.id,
        id: messageId,
        status: 'pending',
      }),
    });
  }

  private async getDraftMessage(
    scope: SocialInboxScope,
    conversationId: string,
    messageId: string,
  ): Promise<SocialMessageDocument> {
    await this.queryService.getConversation(scope, conversationId);

    const draft = await findOrThrow(
      this.prisma.socialMessage,
      {
        where: scopedWhere(scope.organizationId, {
          conversationId,
          id: messageId,
          status: 'draft',
        }),
      },
      'Draft message',
    );

    return draft;
  }
}
