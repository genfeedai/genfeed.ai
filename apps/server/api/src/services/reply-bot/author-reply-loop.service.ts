import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
/**
 * Author-reply conversation loop for brand posts.
 *
 * Implements the X Heavy Ranker lesson: author engages reader replies.
 * Uses COMMENT_RESPONDER path + harness-aware draft generation.
 */

import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { ProcessedTweetsService } from '@api/collections/processed-tweets/services/processed-tweets.service';
import type { ReplyBotConfigDocument } from '@api/collections/reply-bot-configs/schemas/reply-bot-config.schema';
import { ReplyBotConfigsService } from '@api/collections/reply-bot-configs/services/reply-bot-configs.service';
import {
  type SystemWorkflowActionRequest,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import {
  readReplyBotCredentialId,
  toReplyBotCredentialData,
} from '@api/services/campaign/reply-bot-credential.util';
import { mergeAuthorClosedLoopData } from '@api/services/reply-bot/author-closed-loop.util';
import { collectAuthorReplyInbox } from '@api/services/reply-bot/author-reply-inbox.util';
import type {
  AuthorReplyDraftResult,
  AuthorReplyInboxResult,
  AuthorReplySendResult,
  EnsureAuthorResponderResult,
  RecordAuthorClosedLoopParams,
} from '@api/services/reply-bot/author-reply-loop.types';
import {
  AUTHOR_REPLY_ACTION_IDS,
  buildAuthorReplyDraftWorkflowDefinition,
  buildAuthorReplySendWorkflowDefinition,
} from '@api/services/reply-bot/author-reply-workflow-definition';
import { BotActionExecutorService } from '@api/services/reply-bot/bot-action-executor.service';
import { toReplyBotSender } from '@api/services/reply-bot/reply-bot-sender.util';
import { ReplyGenerationService } from '@api/services/reply-bot/reply-generation.service';
import {
  defaultReplyMaxAgeHours,
  getReplyIntentPersona,
  isReplyIntent,
} from '@api/services/reply-bot/reply-intent.util';
import {
  isReplyIntentAutoSkip,
  isReplyIntentSource,
  ReplyIntentClassifierService,
} from '@api/services/reply-bot/reply-intent-classifier.service';
import { SocialMonitorService } from '@api/services/reply-bot/social-monitor.service';
import { XActivitySubscriptionService } from '@api/services/reply-bot/x-activity-subscription.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ReplyBotActionType,
  ReplyBotPlatform,
  ReplyBotType,
  ReplyLength,
  ReplyTone,
  toPrismaCredentialPlatform,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type {
  IReplyBotCredentialData,
  IReplyIntentClassification,
  ReplyIntent,
  ReplyIntentSource,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

type AuthorReplyWorkflowRequest = {
  brandId: string;
  commentAuthor: string;
  commentAuthorId?: string;
  commentId: string;
  commentText: string;
  intent?: ReplyIntent;
  /**
   * Set by the automated inbound path, which already gated the comment on a
   * decision (#4866), so the workflow neither re-decides nor mislabels that
   * intent as an operator override. Absent on an operator's own override.
   */
  intentConfidence?: number;
  intentSource?: ReplyIntentSource;
  organizationId: string;
  parentPostId?: string;
  parentPostPreview?: string;
  platform?: ReplyBotPlatform | 'twitter' | 'youtube';
  replyText?: string;
  userId: string;
};

type AuthorReplyWorkflowState = {
  credentialId?: string;
  draftResult?: AuthorReplyDraftResult;
  intent: ReplyIntent;
  /** Present only when a decision answered; 0..1 (#4866). */
  intentConfidence?: number;
  intentLabel: string;
  intentSource: ReplyIntentSource;
  /** Auto-skip decided by the classifier, not by the persona table (#4866). */
  isIntentAutoSkip: boolean;
  isIntentNeedsReview: boolean;
  platform: ReplyBotPlatform;
  replyText?: string;
  request: AuthorReplyWorkflowRequest;
  sendResult?: {
    error?: string;
    replyContentId?: string;
    replyContentUrl?: string;
    replySent: boolean;
  };
};

@Traced()
@Injectable()
export class AuthorReplyLoopService implements OnModuleInit {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly socialMonitorService: SocialMonitorService,
    private readonly replyGenerationService: ReplyGenerationService,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly replyBotConfigsService: ReplyBotConfigsService,
    @Optional()
    private readonly credentialsService: CredentialsService | undefined,
    private readonly processedTweetsService: ProcessedTweetsService,
    private readonly xActivitySubscriptionService: XActivitySubscriptionService,
    private readonly replyIntentClassifierService: ReplyIntentClassifierService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional()
    private readonly botActionExecutorService?: BotActionExecutorService,
  ) {}

  onModuleInit(): void {
    // The inbound ingestion graph runs `author-reply.send-reply` as a child, and
    // the runner's boot guard requires every child graph to be registered — so
    // both author-reply definitions register here rather than at call time.
    this.systemWorkflowRunner.registerWorkflow(
      buildAuthorReplyDraftWorkflowDefinition(),
    );
    this.systemWorkflowRunner.registerWorkflow(
      buildAuthorReplySendWorkflowDefinition(),
    );
    this.systemWorkflowRunner.registerAction(
      AUTHOR_REPLY_ACTION_IDS.RESOLVE_INTENT,
      (request) => this.resolveIntentAction(request),
    );
    this.systemWorkflowRunner.registerAction(
      AUTHOR_REPLY_ACTION_IDS.RESOLVE_CREDENTIAL,
      (request) => this.resolveCredentialAction(request),
    );
    this.systemWorkflowRunner.registerAction(
      AUTHOR_REPLY_ACTION_IDS.GENERATE_DRAFT,
      (request) => this.generateDraftAction(request),
    );
    this.systemWorkflowRunner.registerAction(
      AUTHOR_REPLY_ACTION_IDS.FINALIZE_DRAFT,
      (request) => this.finalizeDraftAction(request),
    );
    this.systemWorkflowRunner.registerAction(
      AUTHOR_REPLY_ACTION_IDS.SEND,
      (request) => this.sendProviderReplyAction(request),
    );
    this.systemWorkflowRunner.registerAction(
      AUTHOR_REPLY_ACTION_IDS.FINALIZE_SEND,
      (request) => this.finalizeSendAction(request),
    );
  }

  async ensureAuthorResponder(params: {
    brandId: string;
    credentialId?: string;
    isActive?: boolean;
    organizationId: string;
    /** Default twitter; youtube uses 48h age window. */
    platform?: 'twitter' | 'youtube';
    userId: string;
  }): Promise<EnsureAuthorResponderResult> {
    assertPlatformAvailable(params.platform);
    const platform =
      params.platform === 'youtube'
        ? ReplyBotPlatform.YOUTUBE
        : ReplyBotPlatform.TWITTER;
    const maxAgeHours = defaultReplyMaxAgeHours(platform);
    const existing = await this.findAuthorResponderConfig(
      params.organizationId,
      params.brandId,
      platform,
    );

    if (existing) {
      const credentialId =
        params.credentialId ?? this.readCredentialId(existing);
      const shouldActivate =
        params.isActive === true ||
        (params.isActive !== false && Boolean(credentialId));

      if (
        params.isActive !== undefined ||
        (params.credentialId && params.credentialId !== credentialId)
      ) {
        await this.replyBotConfigsService.patch(existing.id, {
          ...(params.credentialId ? { credentialId: params.credentialId } : {}),
          isActive:
            shouldActivate && Boolean(params.credentialId ?? credentialId),
        });
      }

      const refreshed = await this.findAuthorResponderConfig(
        params.organizationId,
        params.brandId,
        platform,
      );

      let xActivity: EnsureAuthorResponderResult['xActivity'];
      if (platform === ReplyBotPlatform.TWITTER) {
        xActivity = await this.trySubscribeXActivity(
          params.organizationId,
          params.brandId,
        );
      }

      return {
        botConfigId: refreshed?.id ?? existing.id,
        created: false,
        isActive: Boolean(refreshed?.isActive ?? existing.isActive),
        maxAgeHours,
        platform,
        ...(xActivity ? { xActivity } : {}),
      };
    }

    const credentialId =
      params.credentialId ??
      (await this.findBrandCredentialId(
        params.organizationId,
        params.brandId,
        platform,
      ));

    if (!credentialId && params.isActive !== false) {
      throw new BadRequestException(
        platform === ReplyBotPlatform.YOUTUBE
          ? 'Connect a YouTube credential for this brand before enabling replies'
          : 'Connect an X/Twitter credential for this brand before enabling replies',
      );
    }

    const created = await this.replyBotConfigsService.create({
      actionType: ReplyBotActionType.REPLY_ONLY,
      brandId: params.brandId,
      context:
        'You are the brand author replying on your own posts. Not reply-guy.',
      credentialId: credentialId ?? undefined,
      description:
        platform === ReplyBotPlatform.YOUTUBE
          ? 'Replies to comments on this brand’s YouTube videos (max 48h old).'
          : 'Replies to comments on this brand’s own X posts (max 24h old).',
      filters: {
        maxAgeHours,
      },
      isActive: Boolean(credentialId) && params.isActive !== false,
      name:
        platform === ReplyBotPlatform.YOUTUBE ? 'YouTube replies' : 'X replies',
      organizationId: params.organizationId,
      platform,
      replyInstructions:
        'Route by intent: warm thanks, answer questions, controlled wit for trolls, skip spam. Stay on-brand. Do not tag Grok.',
      replyLength: ReplyLength.MEDIUM,
      replyTone: ReplyTone.ENGAGING,
      type: ReplyBotType.COMMENT_RESPONDER,
      userId: params.userId,
    });

    let xActivity: EnsureAuthorResponderResult['xActivity'];
    if (platform === ReplyBotPlatform.TWITTER) {
      xActivity = await this.trySubscribeXActivity(
        params.organizationId,
        params.brandId,
      );
    }

    return {
      botConfigId: created.id,
      created: true,
      isActive: Boolean(created.isActive),
      maxAgeHours,
      platform,
      ...(xActivity ? { xActivity } : {}),
    };
  }

  /**
   * Attempt XAA/AAA subscription for the brand's X user (skipped when env off).
   */
  private async trySubscribeXActivity(
    organizationId: string,
    brandId: string,
  ): Promise<EnsureAuthorResponderResult['xActivity']> {
    try {
      const credentialId = await this.findBrandCredentialId(
        organizationId,
        brandId,
        ReplyBotPlatform.TWITTER,
      );
      if (!credentialId) {
        return {
          message: 'No X credential for XAA subscription',
          mode: 'skipped',
        };
      }
      const credential = await this.resolveCredentialsService().findOne({
        id: credentialId,
        organizationId,
      });
      if (!credential?.externalId || !credential.accessToken) {
        return {
          message: 'X credential missing externalId or accessToken',
          mode: 'skipped',
        };
      }
      let userAccessToken: string | undefined;
      try {
        userAccessToken = EncryptionUtil.decrypt(credential.accessToken);
      } catch {
        userAccessToken = credential.accessToken;
      }
      const result =
        await this.xActivitySubscriptionService.ensureSubscriptionForUser({
          externalUserId: credential.externalId,
          userAccessToken,
        });
      return {
        message: result.message,
        mode: result.mode,
      };
    } catch (error: unknown) {
      this.logger.warn(`${this.constructorName} X activity subscribe skipped`, {
        brandId,
        error: error instanceof Error ? error.message : 'unknown',
        organizationId,
      });
      return {
        message:
          error instanceof Error ? error.message : 'XAA subscribe failed',
        mode: 'skipped',
      };
    }
  }

  async getInbox(params: {
    brandId: string;
    hours?: number;
    organizationId: string;
    /** Default twitter; youtube uses official/poll comment fetch when configured. */
    platform?: 'twitter' | 'youtube';
  }): Promise<AuthorReplyInboxResult> {
    assertPlatformAvailable(params.platform);
    return collectAuthorReplyInbox(params, {
      constructorName: this.constructorName,
      loadCredential: this.loadPlatformCredential.bind(this),
      loadProcessedCommentIds: this.loadProcessedCommentIds.bind(this),
      logger: this.logger,
      socialMonitorService: this.socialMonitorService,
    });
  }

  async draftReply(params: {
    brandId: string;
    commentId: string;
    commentText: string;
    commentAuthor: string;
    intent?: ReplyIntent;
    organizationId: string;
    parentPostPreview?: string;
    platform?: ReplyBotPlatform | 'twitter' | 'youtube';
    userId: string;
  }): Promise<AuthorReplyDraftResult> {
    assertPlatformAvailable(params.platform);
    const definition = buildAuthorReplyDraftWorkflowDefinition();
    const { result } =
      await this.systemWorkflowRunner.runWorkflow<AuthorReplyDraftResult>({
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request: params },
        organizationId: params.organizationId,
        source: 'AuthorReplyLoopService.draftReply',
        trigger: WorkflowExecutionTrigger.API,
        userId: params.userId,
      });
    return result;
  }

  async sendReply(params: {
    brandId: string;
    commentId: string;
    commentText: string;
    commentAuthor: string;
    commentAuthorId?: string;
    intent?: ReplyIntent;
    organizationId: string;
    parentPostId: string;
    parentPostPreview?: string;
    platform?: ReplyBotPlatform | 'twitter' | 'youtube';
    replyText?: string;
    userId: string;
  }): Promise<AuthorReplySendResult> {
    assertPlatformAvailable(params.platform);
    const definition = buildAuthorReplySendWorkflowDefinition();
    const { result } =
      await this.systemWorkflowRunner.runWorkflow<AuthorReplySendResult>({
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request: params },
        metadata: {
          brandId: params.brandId,
          parentPostId: params.parentPostId,
        },
        organizationId: params.organizationId,
        source: 'AuthorReplyLoopService.sendReply',
        trigger: WorkflowExecutionTrigger.API,
        userId: params.userId,
      });
    return result;
  }

  /**
   * The inbound auto path classifies once, before it decides to auto-send at
   * all; re-deciding here would pay a second provider call and could disagree
   * with the answer that let the comment through.
   */
  private readUpstreamClassification(
    request: AuthorReplyWorkflowRequest,
  ): IReplyIntentClassification | undefined {
    if (
      !isReplyIntent(request.intent) ||
      !isReplyIntentSource(request.intentSource)
    ) {
      return undefined;
    }

    return {
      ...(request.intentConfidence === undefined
        ? {}
        : { confidence: request.intentConfidence }),
      intent: request.intent,
      isAutoSkip: isReplyIntentAutoSkip(request.intent, request.intentSource),
      isNeedsReview: false,
      source: request.intentSource,
    };
  }

  private async resolveIntentAction(
    action: SystemWorkflowActionRequest,
  ): Promise<AuthorReplyWorkflowState> {
    const request = this.readWorkflowRequest(action.input);
    const classification =
      this.readUpstreamClassification(request) ??
      (await this.replyIntentClassifierService.classify({
        authorHandle: request.commentAuthor,
        brandId: request.brandId,
        commentText: request.commentText,
        organizationId: request.organizationId,
        override: request.intent,
        ...(request.parentPostPreview === undefined
          ? {}
          : { postCaption: request.parentPostPreview }),
        userId: request.userId,
      }));
    const persona = getReplyIntentPersona(classification.intent);
    return {
      intent: classification.intent,
      ...(classification.confidence === undefined
        ? {}
        : { intentConfidence: classification.confidence }),
      intentLabel: persona.label,
      intentSource: classification.source,
      isIntentAutoSkip: classification.isAutoSkip,
      isIntentNeedsReview: classification.isNeedsReview,
      platform: toAuthorReplyPlatform(request.platform),
      request,
    };
  }

  private async resolveCredentialAction(
    action: SystemWorkflowActionRequest,
  ): Promise<AuthorReplyWorkflowState> {
    const state = this.readWorkflowState(action.input);
    const { request } = state;
    const platformLabel =
      state.platform === ReplyBotPlatform.YOUTUBE ? 'YouTube' : 'X';
    const credential =
      state.platform === ReplyBotPlatform.YOUTUBE
        ? await this.loadYouTubeCredential(
            request.organizationId,
            request.brandId,
          )
        : await this.loadTwitterCredential(
            request.organizationId,
            request.brandId,
          );
    if (!credential) {
      throw new BadRequestException(
        `No ${platformLabel} credential for this brand`,
      );
    }
    if (!credential.id) {
      throw new BadRequestException(
        `No ${platformLabel} credential id for this brand`,
      );
    }
    return { ...state, credentialId: credential.id };
  }

  private async generateDraftAction(
    action: SystemWorkflowActionRequest,
  ): Promise<AuthorReplyWorkflowState> {
    const state = this.readWorkflowState(action.input);
    const { request } = state;
    const persona = getReplyIntentPersona(state.intent);
    const explicitReply = request.replyText?.trim();
    if (state.isIntentAutoSkip && !explicitReply && request.parentPostId) {
      throw new BadRequestException(
        `${persona.label} comments are skipped by default — provide replyText to force-send`,
      );
    }
    if (state.isIntentAutoSkip && !request.intent && !explicitReply) {
      return {
        ...state,
        draftResult: {
          commentId: request.commentId,
          draft: '',
          harnessApplied: false,
          intent: state.intent,
          ...(state.intentConfidence === undefined
            ? {}
            : { intentConfidence: state.intentConfidence }),
          intentLabel: state.intentLabel,
          intentSource: state.intentSource,
          isIntentNeedsReview: state.isIntentNeedsReview,
        },
        replyText: '',
      };
    }
    const generated =
      explicitReply ??
      (await this.replyGenerationService.generateReply({
        brandId: request.brandId,
        context: request.parentPostPreview
          ? `Parent post: ${request.parentPostPreview}`
          : undefined,
        customInstructions: [
          state.platform === ReplyBotPlatform.YOUTUBE
            ? 'You are the channel owner replying to a YouTube comment on your video.'
            : 'You are the author of the parent post replying on your own thread.',
          persona.instructions,
          `Tone: ${persona.toneHint}.`,
        ].join(' '),
        length:
          state.intent === 'thanks' || state.intent === 'troll'
            ? ReplyLength.SHORT
            : ReplyLength.MEDIUM,
        organizationId: request.organizationId,
        platform: state.platform,
        tone:
          state.intent === 'troll'
            ? ReplyTone.HUMOROUS
            : state.intent === 'thanks'
              ? ReplyTone.FRIENDLY
              : state.intent === 'question'
                ? ReplyTone.INFORMATIVE
                : ReplyTone.ENGAGING,
        tweetAuthor: request.commentAuthor,
        tweetContent: request.commentText,
        userId: request.userId,
      }));
    const replyText =
      typeof generated === 'string' ? generated : generated.text;
    const notice = typeof generated === 'string' ? undefined : generated.notice;
    return {
      ...state,
      draftResult: {
        commentId: request.commentId,
        draft: replyText,
        harnessApplied: !explicitReply && !notice,
        ...(notice ? { notice } : {}),
        intent: state.intent,
        ...(state.intentConfidence === undefined
          ? {}
          : { intentConfidence: state.intentConfidence }),
        intentLabel: state.intentLabel,
        intentSource: state.intentSource,
        isIntentNeedsReview: state.isIntentNeedsReview,
      },
      replyText,
    };
  }

  private async finalizeDraftAction(
    action: SystemWorkflowActionRequest,
  ): Promise<AuthorReplyDraftResult> {
    const state = this.readWorkflowState(action.input);
    if (!state.draftResult) {
      throw new Error('Author reply workflow did not produce a draft');
    }
    return state.draftResult;
  }

  private async sendProviderReplyAction(
    action: SystemWorkflowActionRequest,
  ): Promise<AuthorReplyWorkflowState> {
    const state = this.readWorkflowState(action.input);
    const replyText = state.replyText?.trim();
    if (!replyText) throw new BadRequestException('Reply text is empty');
    const credentialId = this.requiredString(
      state.credentialId,
      'credentialId',
    );
    const credential =
      state.platform === ReplyBotPlatform.YOUTUBE
        ? await this.loadYouTubeCredential(
            state.request.organizationId,
            state.request.brandId,
          )
        : await this.loadTwitterCredential(
            state.request.organizationId,
            state.request.brandId,
          );
    if (!credential || credential.id !== credentialId) {
      throw new BadRequestException('Author reply credential changed');
    }
    credential.organizationId = state.request.organizationId;
    credential.brandId = state.request.brandId;
    const result = await this.requireBotActionExecutor().postReply(
      credential,
      {
        authorId: state.request.commentAuthorId ?? '',
        authorUsername: state.request.commentAuthor,
        createdAt: new Date(),
        id: state.request.commentId,
        rootContentId: state.request.parentPostId,
        text: state.request.commentText,
      },
      replyText,
      toReplyBotSender(state.request),
    );
    const error = result.error;
    const replyContentId = result.contentId;
    const replyContentUrl = result.contentUrl;
    return {
      ...state,
      sendResult: {
        ...(error === undefined ? {} : { error }),
        ...(replyContentId === undefined ? {} : { replyContentId }),
        ...(replyContentUrl === undefined ? {} : { replyContentUrl }),
        replySent: result.success,
      },
    };
  }

  private async finalizeSendAction(
    action: SystemWorkflowActionRequest,
  ): Promise<AuthorReplySendResult> {
    const state = this.readWorkflowState(action.input);
    const result = state.sendResult;
    if (!result) throw new Error('Author reply workflow did not send a reply');
    const parentPostId = this.requiredString(
      state.request.parentPostId,
      'parentPostId',
    );
    if (result.replySent) {
      await this.recordAuthorClosedLoop({
        brandId: state.request.brandId,
        commentId: state.request.commentId,
        organizationId: state.request.organizationId,
        parentPostId,
        platform: state.platform,
        replyContentId: result.replyContentId,
      });
      try {
        await this.processedTweetsService.markAsProcessed(
          state.request.commentId,
          state.request.organizationId,
          ReplyBotType.COMMENT_RESPONDER,
        );
      } catch {
        // The provider send is authoritative; duplicate processed markers are benign.
      }
    }
    const contentId = result.replyContentId;
    const contentUrl = result.replyContentUrl;
    const error = result.error;
    return {
      commentId: state.request.commentId,
      ...(contentId === undefined ? {} : { contentId }),
      ...(contentUrl === undefined ? {} : { contentUrl }),
      ...(error === undefined ? {} : { error }),
      intent: state.intent,
      replyText: this.requiredString(state.replyText, 'replyText'),
      success: result.replySent,
    };
  }

  private readWorkflowRequest(
    input: Record<string, unknown>,
  ): AuthorReplyWorkflowRequest {
    const request = readRecord(input.request);
    return request as AuthorReplyWorkflowRequest;
  }

  private readWorkflowState(
    input: Record<string, unknown>,
  ): AuthorReplyWorkflowState {
    const state = readRecord(input.state);
    return (
      Object.keys(state).length > 0 ? state : input
    ) as AuthorReplyWorkflowState;
  }

  private requiredString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`Author reply action requires ${field}`);
    }
    return value;
  }

  private requireBotActionExecutor(): BotActionExecutorService {
    if (!this.botActionExecutorService) {
      throw new Error('Author reply bot action executor is unavailable');
    }
    return this.botActionExecutorService;
  }

  async recordAuthorClosedLoop(
    params: RecordAuthorClosedLoopParams,
  ): Promise<void> {
    try {
      const target = await this.prisma.contentPerformance.findFirst({
        orderBy: { measuredAt: 'desc' },
        where: scopedWhere(params.organizationId, {
          externalPostId: params.parentPostId,
          ...(params.brandId ? { brandId: params.brandId } : {}),
        }),
        select: { data: true, id: true },
      });

      if (!target) {
        // Create a lightweight performance row so closed loops are not lost.
        await this.prisma.contentPerformance.create({
          data: {
            brandId: params.brandId,
            data: mergeAuthorClosedLoopData(
              {},
              {
                commentId: params.commentId,
                replyContentId: params.replyContentId,
              },
            ) as Prisma.InputJsonValue,
            externalPostId: params.parentPostId,
            measuredAt: new Date(),
            organizationId: params.organizationId,
            platform: params.platform ?? 'twitter',
            source: 'author-reply-loop',
          },
        });
        return;
      }

      await this.prisma.contentPerformance.update({
        data: {
          data: mergeAuthorClosedLoopData(target.data, {
            commentId: params.commentId,
            replyContentId: params.replyContentId,
          }) as Prisma.InputJsonValue,
        },
        where: scopedWhere(params.organizationId, { id: target.id }),
      });
    } catch (error: unknown) {
      this.logger.warn(`${this.constructorName} closed-loop record failed`, {
        error: error instanceof Error ? error.message : 'unknown',
        parentPostId: params.parentPostId,
      });
    }
  }

  /**
   * Owner user id for billing/auto-send, from the active comment_responder
   * config. A bot that is switched off has no owner to send for.
   */
  async findResponderOwnerUserId(
    organizationId: string,
    brandId: string,
    platform: ReplyBotPlatform = ReplyBotPlatform.TWITTER,
  ): Promise<string | undefined> {
    const config = await this.findAuthorResponderConfig(
      organizationId,
      brandId,
      platform,
    );
    if (!config?.isActive) {
      return undefined;
    }
    // Scalar FK only — the Document `user` alias is undefined at runtime.
    return typeof config.userId === 'string' && config.userId
      ? config.userId
      : undefined;
  }

  private async findAuthorResponderConfig(
    organizationId: string,
    brandId: string,
    platform: ReplyBotPlatform = ReplyBotPlatform.TWITTER,
  ): Promise<ReplyBotConfigDocument | null> {
    const configs = await this.replyBotConfigsService.find({
      brandId,
      isDeleted: false,
      organizationId,
      type: ReplyBotType.COMMENT_RESPONDER,
    });
    const platformKey = String(platform).toLowerCase();
    const matches = configs.filter((config) => {
      const fromRoot = String(config.platform ?? '').toLowerCase();
      const fromConfig = String(
        (config.config as Record<string, unknown> | undefined)?.platform ?? '',
      ).toLowerCase();
      return fromRoot === platformKey || fromConfig === platformKey;
    });
    return matches.find((config) => config.isActive) ?? matches[0] ?? null;
  }

  private readCredentialId(config: ReplyBotConfigDocument): string | undefined {
    return readReplyBotCredentialId(config as Record<string, unknown>);
  }

  /**
   * Fallback for bot configs written before accounts were addressable.
   *
   * A reply bot speaks *as* an account, so it may only fall back while the
   * answer is unambiguous. Once the brand holds more than one account on the
   * platform, the correct one is unknowable from the config, and replying from
   * a guessed account is worse than not replying — so this fails closed and the
   * operator repoints the bot at a credential.
   */
  private async findBrandCredentialId(
    organizationId: string,
    brandId: string,
    platform: ReplyBotPlatform,
  ): Promise<string | undefined> {
    const prismaPlatform = toPrismaCredentialPlatform(platform);
    if (!prismaPlatform) {
      return undefined;
    }
    const credentials = await this.prisma.credential.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
      take: 2,
      where: scopedWhere(organizationId, {
        brandId,
        isDeleted: false,
        platform: prismaPlatform,
      }),
    });

    if (credentials.length > 1) {
      this.logger.warn(
        `${AuthorReplyLoopService.name} reply bot has no credentialId and the brand holds ${credentials.length} ${platform} accounts; refusing to guess`,
        { brandId, organizationId, platform },
      );
      return undefined;
    }

    return credentials[0]?.id;
  }

  private async loadPlatformCredential(
    organizationId: string,
    brandId: string,
    platform: ReplyBotPlatform,
  ): Promise<IReplyBotCredentialData | null> {
    const config = await this.findAuthorResponderConfig(
      organizationId,
      brandId,
      platform,
    );
    const credentialId =
      (config ? this.readCredentialId(config) : undefined) ??
      (await this.findBrandCredentialId(organizationId, brandId, platform));

    if (!credentialId) {
      return null;
    }

    const credential = await this.resolveCredentialsService().findOne({
      id: credentialId,
      organizationId,
    });
    if (!credential) {
      throw new NotFoundException('Credential', credentialId);
    }

    const shaped = toReplyBotCredentialData(
      credential as unknown as Record<string, unknown>,
      {
        brandId,
        organizationId,
        platform,
      },
    );
    if (!shaped) {
      return null;
    }
    return shaped;
  }

  private resolveCredentialsService(): CredentialsService {
    if (this.credentialsService) {
      return this.credentialsService;
    }
    const resolved = resolveOptionalProvider(
      this.moduleRef,
      CredentialsService,
    );
    if (resolved) {
      return resolved;
    }
    throw new BadRequestException('Connected account service is unavailable');
  }

  private loadTwitterCredential(
    organizationId: string,
    brandId: string,
  ): Promise<IReplyBotCredentialData | null> {
    return this.loadPlatformCredential(
      organizationId,
      brandId,
      ReplyBotPlatform.TWITTER,
    );
  }

  private loadYouTubeCredential(
    organizationId: string,
    brandId: string,
  ): Promise<IReplyBotCredentialData | null> {
    return this.loadPlatformCredential(
      organizationId,
      brandId,
      ReplyBotPlatform.YOUTUBE,
    );
  }

  private async loadProcessedCommentIds(
    organizationId: string,
  ): Promise<Set<string>> {
    try {
      const rows = await this.prisma.processedTweet.findMany({
        select: { tweetId: true },
        take: 500,
        where: {
          organizationId,
          processedBy: ReplyBotType.COMMENT_RESPONDER,
        },
      });
      return new Set(rows.map((row) => row.tweetId).filter(Boolean));
    } catch {
      return new Set();
    }
  }
}

/** Author-reply surfaces only support X + YouTube today. */
function toAuthorReplyPlatform(
  platform?: ReplyBotPlatform | string,
): ReplyBotPlatform {
  const normalized = String(platform ?? '')
    .trim()
    .toLowerCase();
  if (normalized === ReplyBotPlatform.YOUTUBE || normalized === 'youtube') {
    return ReplyBotPlatform.YOUTUBE;
  }
  return ReplyBotPlatform.TWITTER;
}
