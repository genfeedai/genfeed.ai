import { BotActivitiesService } from '@api/collections/bot-activities/services/bot-activities.service';
import { loadOrganizationAccountCheck } from '@api/collections/credentials/utils/organization-account.util';
import { ProcessedTweetsService } from '@api/collections/processed-tweets/services/processed-tweets.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import {
  type SystemWorkflowActionRequest,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { AuthorReplyLoopService } from '@api/services/reply-bot/author-reply-loop.service';
import type { AuthorResponder } from '@api/services/reply-bot/author-reply-loop.types';
import {
  RateLimitService,
  type ReplyBotPerson,
} from '@api/services/reply-bot/rate-limit.service';
import {
  buildReplyInboundWorkflowDefinition,
  REPLY_INGESTION_ACTION_IDS,
  type ReplyInboundWorkflowInput,
  type ReplyInboundWorkflowResult,
} from '@api/services/reply-bot/reply-ingestion-workflow-definition';
import { ReplyIntentClassifierService } from '@api/services/reply-bot/reply-intent-classifier.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  BotActivitySkipReason,
  BotActivityStatus,
  ReplyBotPlatform,
  ReplyBotType,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type { IReplyIntentClassification } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit } from '@nestjs/common';

type InboundPreparation = {
  /** The commenter's cooldown slot this run holds. */
  cooldown?: { botConfigId: string; reservedAt: string };
  input: ReplyInboundWorkflowInput;
  items: Array<Record<string, unknown>>;
  outcome?: ReplyInboundWorkflowResult;
};

@Traced()
@Injectable()
export class ReplyInboundProcessorService implements OnModuleInit {
  constructor(
    private readonly processedTweetsService: ProcessedTweetsService,
    private readonly botActivitiesService: BotActivitiesService,
    private readonly authorReplyLoopService: AuthorReplyLoopService,
    private readonly workflowRunner: SystemWorkflowRunnerService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
    private readonly replyIntentClassifierService: ReplyIntentClassifierService,
    private readonly prisma: PrismaService,
    private readonly rateLimitService: RateLimitService,
  ) {}

  onModuleInit(): void {
    this.workflowRunner.registerWorkflow(buildReplyInboundWorkflowDefinition());
    this.workflowRunner.registerAction(
      REPLY_INGESTION_ACTION_IDS.PREPARE_INBOUND,
      (request) => this.prepareAction(request),
    );
    this.workflowRunner.registerAction(
      REPLY_INGESTION_ACTION_IDS.FINALIZE_INBOUND,
      (request) => this.finalizeAction(request),
    );
  }

  async enqueue(data: ReplyInboundWorkflowInput): Promise<{ jobId: string }> {
    const definition = buildReplyInboundWorkflowDefinition();
    const jobId = await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request: data },
        metadata: { commentId: data.commentId },
        organizationId: data.organizationId,
        source: `reply-inbound-${data.source}`,
        trigger: WorkflowExecutionTrigger.EVENT,
      },
      `reply-inbound-${data.organizationId}-${data.commentId}`,
      {
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      },
    );
    return { jobId };
  }

  async process(
    data: ReplyInboundWorkflowInput,
  ): Promise<ReplyInboundWorkflowResult> {
    const definition = buildReplyInboundWorkflowDefinition();
    const { result } =
      await this.workflowRunner.runWorkflow<ReplyInboundWorkflowResult>({
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request: data },
        organizationId: data.organizationId,
        source: 'ReplyInboundProcessorService.process',
        trigger: WorkflowExecutionTrigger.SCHEDULED,
      });
    return result;
  }

  private async prepareAction(
    action: SystemWorkflowActionRequest,
  ): Promise<InboundPreparation> {
    const input = this.readInput(action.input.request);
    const baseResult = {
      commentId: input.commentId,
      organizationId: input.organizationId,
    };
    const already = await this.processedTweetsService.isProcessed(
      input.commentId,
      input.organizationId,
      ReplyBotType.COMMENT_RESPONDER,
    );
    if (already) {
      return {
        input,
        items: [],
        outcome: { ...baseResult, skipped: true, success: true },
      };
    }
    // A comment already queued for a person is not decided again. This job
    // is keyed per comment and replaces its own terminal run, so a redelivered
    // webhook would otherwise spend another decision and, on a confident
    // answer, auto-reply to something a human was asked to handle (#4866).
    const hold = await this.botActivitiesService.findIntentReviewHold(
      input.organizationId,
      input.commentId,
    );
    if (hold) {
      return {
        input,
        items: [],
        outcome: { ...baseResult, skipped: true, success: true },
      };
    }

    const platform = this.resolvePlatform(input);
    // Not marked as processed: a person can still answer it from the inbox.
    const isOrganizationAccount = await loadOrganizationAccountCheck(
      this.prisma,
      input.organizationId,
      platform,
    );
    if (
      isOrganizationAccount({
        externalId: input.commentAuthorId,
        handle: input.commentAuthorUsername,
      })
    ) {
      return {
        input,
        items: [],
        outcome: { ...baseResult, skipped: true, success: true },
      };
    }
    const responder = input.brandId
      ? await this.authorReplyLoopService.findActiveResponder(
          input.organizationId,
          input.brandId,
          platform,
        )
      : undefined;
    if (!responder) return this.decideInbound(input, platform, undefined);

    // Before the comment is classified, so a held-back one costs no decision.
    const reservation = await this.rateLimitService.reserveCooldown(
      responder.botConfigId,
      input.organizationId,
      this.readCommenter(input),
    );
    if (!reservation.allowed) {
      // Not marked as processed: it stays in the author inbox, and the bot's
      // next poll picks it up once the cooldown is over.
      await this.recordSkip(input, responder, {
        errorMessage: reservation.reason,
        skipReason: BotActivitySkipReason.RATE_LIMITED,
      });
      return {
        input,
        items: [],
        outcome: { ...baseResult, skipped: true, success: true },
      };
    }
    const cooldown = reservation.reservedAt
      ? {
          botConfigId: responder.botConfigId,
          reservedAt: reservation.reservedAt,
        }
      : undefined;
    try {
      const preparation = await this.decideInbound(input, platform, responder);
      if (preparation.items.length > 0) {
        return { ...preparation, ...(cooldown ? { cooldown } : {}) };
      }
      await this.releaseCooldown(input, cooldown);
      return preparation;
    } catch (error: unknown) {
      await this.releaseCooldown(input, cooldown);
      throw error;
    }
  }

  /** Classifies the comment and prepares the reply, or says why there is none. */
  private async decideInbound(
    input: ReplyInboundWorkflowInput,
    platform: ReplyBotPlatform,
    responder: AuthorResponder | undefined,
  ): Promise<InboundPreparation> {
    const baseResult = {
      commentId: input.commentId,
      organizationId: input.organizationId,
    };
    const classification = await this.replyIntentClassifierService.classify({
      authorHandle: input.commentAuthorUsername,
      ...(input.brandId === undefined ? {} : { brandId: input.brandId }),
      commentText: input.commentText,
      organizationId: input.organizationId,
      ...(input.parentPostPreview === undefined
        ? {}
        : { postCaption: input.parentPostPreview }),
    });
    const { intent } = classification;

    // Uncertain: no auto-reply, and deliberately no markAsProcessed either —
    // a processed comment drops out of the author inbox, and queueing it for
    // a person is the whole point of the confidence gate (#4866). The hold
    // record is what keeps the next delivery from deciding it again.
    if (classification.isNeedsReview) {
      if (responder) {
        await this.recordIntentReviewHold(input, responder, classification);
      }
      return {
        input,
        items: [],
        outcome: { ...baseResult, skipped: true, success: true },
      };
    }

    if (classification.isAutoSkip) {
      await this.processedTweetsService.markAsProcessed(
        input.commentId,
        input.organizationId,
        ReplyBotType.COMMENT_RESPONDER,
      );
      return {
        input,
        items: [],
        outcome: { ...baseResult, skipped: true, success: true },
      };
    }
    if (!input.brandId) {
      return {
        input,
        items: [],
        outcome: {
          ...baseResult,
          error: 'brandId required for auto-send',
          skipped: true,
          success: false,
        },
      };
    }
    if (!responder) {
      return {
        input,
        items: [],
        outcome: {
          ...baseResult,
          error:
            'no reply bot owner — enable auto-replies for this brand first',
          skipped: true,
          success: false,
        },
      };
    }
    return {
      input,
      items: [
        {
          brandId: input.brandId,
          commentAuthor: input.commentAuthorUsername,
          ...(input.commentAuthorId === undefined
            ? {}
            : { commentAuthorId: input.commentAuthorId }),
          commentId: input.commentId,
          commentText: input.commentText,
          intent,
          ...(classification.confidence === undefined
            ? {}
            : { intentConfidence: classification.confidence }),
          intentSource: classification.source,
          organizationId: input.organizationId,
          parentPostId: input.parentPostId,
          ...(input.parentPostPreview === undefined
            ? {}
            : { parentPostPreview: input.parentPostPreview }),
          platform,
          userId: responder.userId,
        },
      ],
    };
  }

  private async finalizeAction(
    action: SystemWorkflowActionRequest,
  ): Promise<ReplyInboundWorkflowResult> {
    const state = this.readRecord(action.input.state) as InboundPreparation;
    if (state.outcome) return state.outcome;
    const input = this.readInput(state.input);
    const batch = this.readRecord(action.input.batch);
    const results = Array.isArray(batch.results) ? batch.results : [];
    const first = this.readRecord(results[0]);
    const result = this.readRecord(first.result);
    const error = typeof result.error === 'string' ? result.error : undefined;
    if (result.success !== true) {
      await this.releaseCooldown(input, state.cooldown);
    }
    return {
      commentId: input.commentId,
      ...(error === undefined ? {} : { error }),
      organizationId: input.organizationId,
      skipped: false,
      success: result.success === true,
    };
  }

  private resolvePlatform(input: ReplyInboundWorkflowInput): ReplyBotPlatform {
    return input.platform === 'youtube'
      ? ReplyBotPlatform.YOUTUBE
      : ReplyBotPlatform.TWITTER;
  }

  private readCommenter(input: ReplyInboundWorkflowInput): ReplyBotPerson {
    return { handle: input.commentAuthorUsername, id: input.commentAuthorId };
  }

  private async releaseCooldown(
    input: ReplyInboundWorkflowInput,
    cooldown: InboundPreparation['cooldown'],
  ): Promise<void> {
    if (!cooldown) return;
    await this.rateLimitService.releaseCooldown(
      cooldown.botConfigId,
      input.organizationId,
      this.readCommenter(input),
      cooldown.reservedAt,
    );
  }

  /**
   * The same skipped activity the orchestrator path writes for an uncertain
   * comment, so the hold is one record whichever path found the comment.
   * Without a responder nothing could auto-send it anyway, and an activity row
   * needs an owner — so there is nothing to hold.
   */
  private recordIntentReviewHold(
    input: ReplyInboundWorkflowInput,
    responder: AuthorResponder,
    classification: IReplyIntentClassification,
  ): Promise<void> {
    return this.recordSkip(input, responder, {
      errorMessage:
        'Intent confidence below threshold — queued for human review',
      intent: classification.intent,
      ...(classification.confidence === undefined
        ? {}
        : { intentConfidence: classification.confidence }),
      intentSource: classification.source,
      isIntentNeedsReview: true,
      skipReason: BotActivitySkipReason.NEEDS_REVIEW,
    });
  }

  private async recordSkip(
    input: ReplyInboundWorkflowInput,
    responder: AuthorResponder,
    details: Record<string, unknown>,
  ): Promise<void> {
    await this.botActivitiesService.create({
      ...details,
      botType: ReplyBotType.COMMENT_RESPONDER,
      brandId: input.brandId,
      completedAt: new Date(),
      organizationId: input.organizationId,
      replyBotConfigId: responder.botConfigId,
      status: BotActivityStatus.SKIPPED,
      ...(input.commentAuthorId === undefined
        ? {}
        : { triggerTweetAuthorId: input.commentAuthorId }),
      triggerTweetAuthorUsername: input.commentAuthorUsername,
      triggerTweetId: input.commentId,
      triggerTweetText: input.commentText,
      userId: responder.userId,
    });
  }

  private readInput(value: unknown): ReplyInboundWorkflowInput {
    const input = this.readRecord(value);
    return input as unknown as ReplyInboundWorkflowInput;
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}
