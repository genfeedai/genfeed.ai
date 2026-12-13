import { randomUUID } from 'node:crypto';
import type {
  SocialConversationDocument,
  SocialMessage,
  SocialMessageDocument,
} from '@api/collections/social-inbox/schemas/social-inbox.schema';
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
  OutboundWorkflowOptions,
  SocialActionInput,
  SocialConversationPatch,
  SocialInboxScope,
  SocialWorkflowReplyInput,
  SocialWorkflowReplyReason,
  SocialWorkflowReplyResult,
} from '@api/collections/social-inbox/services/social-inbox.types';
import {
  buildActionProvenance,
  buildConversationUpdate,
  readOutboundState,
  requireOutboundString,
  type SocialInboxOutboundWorkflowState,
  toOutboundScope,
  toSocialActionInput,
} from '@api/collections/social-inbox/services/social-inbox-action-state.util';
import { SocialInboxDmSenderService } from '@api/collections/social-inbox/services/social-inbox-dm-sender.service';
import {
  buildSocialInboxOutboundWorkflowDefinition,
  SOCIAL_INBOX_OUTBOUND_ACTION_IDS,
} from '@api/collections/social-inbox/services/social-inbox-outbound-workflow-definition';
import { SocialInboxQueryService } from '@api/collections/social-inbox/services/social-inbox-query.service';
import { SocialInboxReadStateService } from '@api/collections/social-inbox/services/social-inbox-read-state.service';
import { SocialInboxRealtimeService } from '@api/collections/social-inbox/services/social-inbox-realtime.service';
import {
  type SystemWorkflowActionRequest,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { scopedWhere } from '@api/index';
import { assertYoutubeMemberApproval } from '@api/publish-approvals/youtube-member-approval';
import { CacheService } from '@api/services/cache/cache.service';
import { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { ThreadsReplyService } from '@api/services/integrations/threads/services/threads-reply.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { mapTwitterApiError } from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { findOrThrow } from '@api/shared/utils/find-or-throw/find-or-throw.util';
import { Platform, WorkflowExecutionTrigger } from '@genfeedai/contracts';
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

/** Automated reply rows that already answer a commenter (failed ones do not). */
const ANSWERING_REPLY_STATUSES = ['approved', 'draft', 'pending', 'sent'];

export type { SocialInboxOutboundWorkflowState } from '@api/collections/social-inbox/services/social-inbox-action-state.util';

@Traced()
@Injectable()
export class SocialInboxActionService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly youtubeService: YoutubeService,
    private readonly instagramService: InstagramService,
    private readonly facebookService: FacebookService,
    private readonly threadsReplyService: ThreadsReplyService,
    private readonly twitterService: TwitterService,
    private readonly linkedInService: LinkedInService,
    private readonly queryService: SocialInboxQueryService,
    private readonly readStateService: SocialInboxReadStateService,
    private readonly realtimeService: SocialInboxRealtimeService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly dmSender: SocialInboxDmSenderService,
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
    return this.runOutboundWorkflow('dm', scope, conversationId, input);
  }

  /**
   * Answer a comment from a workflow's Post Reply step. A commenter gets one
   * automated reply per post: their later comments on it are skipped. With
   * Auto-send off, or on YouTube from a workflow version no member saved in
   * the app, the reply waits in the Inbox as a draft.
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
      conversation.credentialId ?? 'none',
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
        text: input.text,
        ...(input.idempotencyKey
          ? { idempotencyKey: input.idempotencyKey }
          : {}),
        ...(input.workflowRunId ? { workflowRunId: input.workflowRunId } : {}),
      };
      const draftReason = this.readWorkflowDraftReason(conversation, input);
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
        { hasYoutubeMemberConsent: true },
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

  private readWorkflowDraftReason(
    conversation: SocialConversationDocument,
    input: SocialWorkflowReplyInput,
  ): SocialWorkflowReplyReason | undefined {
    if (!input.isAutoSendEnabled) return 'auto_send_off';
    if (conversation.platform === Platform.YOUTUBE && !input.hasMemberConsent)
      return 'youtube_needs_member_version';
    return undefined;
  }

  /**
   * Whether a workflow already answered this commenter on this post, in any
   * of their conversations there. A retry of the same step (same idempotency
   * key) does not count, so it can finish what it started.
   */
  private async hasAnsweredCommenter(
    conversation: SocialConversationDocument,
    idempotencyKey: string | undefined,
  ): Promise<boolean> {
    // Without both a commenter and a post to scope by, only this thread counts.
    const conversationIds =
      conversation.participantExternalId && conversation.sourceContentId
        ? (
            await this.prisma.socialConversation.findMany({
              select: { id: true },
              where: scopedWhere(conversation.organizationId, {
                credentialId: conversation.credentialId,
                participantExternalId: conversation.participantExternalId,
                platform: conversation.platform,
                sourceContentId: conversation.sourceContentId,
              }),
            })
          ).map((item) => item.id)
        : [conversation.id];
    if (!conversationIds.includes(conversation.id)) {
      conversationIds.push(conversation.id);
    }

    // A step's own row is the only one that can share its key, so two rows
    // settle it.
    const replies = await this.prisma.socialMessage.findMany({
      select: { idempotencyKey: true },
      take: 2,
      where: scopedWhere(conversation.organizationId, {
        conversationId: { in: conversationIds },
        direction: 'outbound',
        messageType: 'reply',
        status: { in: ANSWERING_REPLY_STATUSES },
        workflowRunId: { not: null },
      }),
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
    options: OutboundWorkflowOptions = {},
  ): Promise<SocialMessageDocument> {
    // A YouTube comment reply goes out only on a member's request: one made in
    // the app, or a workflow version a member saved there. Drafts stay open to
    // MCP and agents; approving one here is the member's yes.
    if (messageType === 'reply' && !options.hasYoutubeMemberConsent) {
      const conversation = await this.queryService.getConversation(
        scope,
        conversationId,
      );
      if (conversation.platform === Platform.YOUTUBE)
        assertYoutubeMemberApproval('reply');
    }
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

  private async executeProviderReplyAction(
    input: SocialInboxOutboundWorkflowState,
  ): Promise<OutboundPublishResult> {
    const organizationId = input.organizationId;
    const conversation = await this.queryService.getConversation(
      { organizationId },
      input.conversationId,
    );
    const text = input.body;

    if (!conversation.brandId) {
      throw new BadRequestException('A brand is required to publish replies');
    }

    if (conversation.platform === Platform.YOUTUBE) {
      const parentCommentId = conversation.externalParentId;
      if (!parentCommentId) {
        throw new BadRequestException(
          'YouTube reply requires a parent comment id',
        );
      }

      const result = await this.youtubeService.postCommentReply(
        conversation.organizationId,
        conversation.brandId,
        parentCommentId,
        text,
        conversation.credentialId ?? undefined,
      );

      return {
        messageId: result.commentId,
        ...(conversation.sourceContentUrl
          ? { url: conversation.sourceContentUrl }
          : {}),
      };
    }

    if (
      conversation.platform === Platform.FACEBOOK ||
      conversation.platform === Platform.INSTAGRAM
    ) {
      const isFacebook = conversation.platform === Platform.FACEBOOK;
      const parentCommentId =
        conversation.externalParentId ?? conversation.externalConversationId;
      if (!parentCommentId) {
        throw new BadRequestException(
          `${isFacebook ? 'Facebook' : 'Instagram'} reply requires a comment id`,
        );
      }

      // Both answer a comment with a comment on it, posted as the connected
      // Page or professional account.
      const reply = isFacebook
        ? this.facebookService.postComment.bind(this.facebookService)
        : this.instagramService.replyToComment.bind(this.instagramService);
      const result = await reply(
        conversation.organizationId,
        conversation.brandId,
        parentCommentId,
        text,
        conversation.credentialId ?? undefined,
      );

      return {
        messageId: result.commentId,
        ...(conversation.sourceContentUrl
          ? { url: conversation.sourceContentUrl }
          : {}),
      };
    }

    if (conversation.platform === Platform.THREADS) {
      const replyToId =
        conversation.externalParentId ?? conversation.externalConversationId;
      if (!replyToId) {
        throw new BadRequestException('Threads reply requires a reply id');
      }

      const result = await this.threadsReplyService.replyTo(
        conversation.organizationId,
        conversation.brandId,
        replyToId,
        text,
        conversation.credentialId ?? undefined,
      );

      return { messageId: result.replyId, inReplyToId: replyToId };
    }

    if (conversation.platform === Platform.TWITTER) {
      return this.postTwitterReply(conversation, conversation.brandId, text);
    }

    if (conversation.platform === Platform.LINKEDIN) {
      const commentUrn = conversation.externalParentId;
      // Threads synced before replies shipped hold a bare comment id, which
      // LinkedIn cannot answer: the next sync opens a thread that can.
      if (!commentUrn?.startsWith('urn:li:comment:')) {
        throw new BadRequestException(
          'LinkedIn reply requires the full comment URN: sync the inbox again',
        );
      }

      const result = await this.linkedInService.replyToComment(
        conversation.organizationId,
        conversation.brandId,
        commentUrn,
        text,
        conversation.credentialId ?? undefined,
      );

      return {
        messageId: result.commentId,
        ...(conversation.sourceContentUrl
          ? { url: conversation.sourceContentUrl }
          : {}),
      };
    }

    throw new BadRequestException(
      `${conversation.platform} replies are not supported`,
    );
  }

  /**
   * Reply on X to the latest inbound tweet in the thread, falling back to the
   * tweet that opened the conversation. Posts through `TwitterService.postTweet`
   * (the same call the author reply loop uses), which resolves the
   * conversation's X credential and refreshes its OAuth token.
   */
  private async postTwitterReply(
    conversation: SocialConversationDocument,
    brandId: string,
    text: string,
  ): Promise<OutboundPublishResult> {
    const latestInbound = await this.prisma.socialMessage.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { externalMessageId: true },
      where: scopedWhere(conversation.organizationId, {
        conversationId: conversation.id,
        direction: 'inbound',
        externalMessageId: { not: null },
      }),
    });
    const inReplyToId =
      latestInbound?.externalMessageId ?? conversation.externalParentId;
    if (!inReplyToId) {
      throw new BadRequestException('X reply requires a tweet id');
    }

    let tweetId: string | undefined;
    try {
      tweetId = await this.twitterService.postTweet(
        conversation.organizationId,
        brandId,
        text,
        inReplyToId,
        {},
        conversation.credentialId ?? undefined,
      );
    } catch (error: unknown) {
      throw new BadGatewayException(mapTwitterApiError(error));
    }

    if (!tweetId) {
      throw new BadGatewayException('X did not return the posted reply id');
    }

    return {
      inReplyToId,
      messageId: tweetId,
      url: conversation.accountHandle
        ? this.twitterService.buildTweetUrl(tweetId, conversation.accountHandle)
        : `https://x.com/i/status/${tweetId}`,
    };
  }

  private async executeProviderDmAction(
    input: SocialInboxOutboundWorkflowState,
  ): Promise<{ messageId: string }> {
    const conversation = await this.queryService.getConversation(
      { organizationId: input.organizationId },
      input.conversationId,
    );

    return this.dmSender.send(conversation, input.body, input.recipientId);
  }

  private async completeOutboundAction(
    state: SocialInboxOutboundWorkflowState,
    conversation: SocialConversationDocument,
  ): Promise<string> {
    const now = new Date();
    const finalized = await this.prisma.socialMessage.updateMany({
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
          platform: conversation.platform,
          postId: conversation.postId,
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
