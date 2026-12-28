import type {
  DispatchVideoGenerationParams,
  VideoGenerationProviderResult,
} from '@api/collections/videos/services/video-generation.types';
import { isKnownVideoDispatchFailure } from '@api/collections/videos/services/video-generation-dispatch-error.util';
import { VideoGenerationProviderDispatchService } from '@api/collections/videos/services/video-generation-provider-dispatch.service';
import { dispatchRoutedVideo } from '@api/collections/videos/services/video-generation-routed-offer.util';
import type { SubmissionAttemptOutcome } from '@api/collections/videos/services/video-generation-submission-tracker';
import { bindContinuationToOffer } from '@api/collections/workflows/services/workflow-continuation-offer.util';
import {
  type PendingWorkflowOutput,
  WorkflowEngineExecutorHelperService,
} from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import type { WorkflowVideoProviderPlan } from '@api/collections/workflows/services/workflow-media-provider-plan.interface';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ModelBillableQuoteSnapshot } from '@genfeedai/contracts/interfaces';
import type {
  ExecutableNode,
  ExecutionContext,
} from '@genfeedai/workflows/engine';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

interface WorkflowVideoJob {
  /** The organization's own provider key. */
  apiKey?: string;
  context: ExecutionContext;
  /** The prepared input with its media addresses authorized. */
  input: Record<string, unknown>;
  node: ExecutableNode;
  prepared: WorkflowVideoProviderPlan;
  /** Frozen price of a run on platform credits. */
  quote?: ModelBillableQuoteSnapshot;
}

type AcceptedVideo = VideoGenerationProviderResult & { externalId: string };

/** Sends a workflow video step through the provider route of direct generation. */
@Traced()
@Injectable()
export class WorkflowVideoDispatchService {
  constructor(
    private readonly helper: WorkflowEngineExecutorHelperService,
    private readonly providers: VideoGenerationProviderDispatchService,
    private readonly polls: VideoGenerationPollSchedulerService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  async generate(
    job: WorkflowVideoJob,
  ): Promise<PendingWorkflowOutput & { provider: string }> {
    const { context, prepared, quote } = job;
    const isByok = Boolean(job.apiKey);
    const attempts: SubmissionAttemptOutcome[] = [];
    let accepted: AcceptedVideo | undefined;
    const pending = await this.helper.createAndLinkProcessingOutput({
      continuation: {
        actionId: 'videoGen',
        context,
        isByok,
        node: job.node,
        provider: quote?.routedDispatch?.provider ?? prepared.provider,
      },
      // One unclear submission keeps the hold, whatever a later offer answered.
      isRejected: () =>
        attempts
          .filter((attempt) => attempt.started)
          .every((attempt) => isKnownVideoDispatchFailure(attempt.error)),
      onProviderAccepted: async ({ ingredientId }) => {
        // Replicate runs already finish by webhook and the continuation sweep.
        if (accepted && accepted.provider !== 'replicate')
          await this.polls.schedule(accepted, {
            ingredientId,
            isByok,
            organizationId: context.organizationId,
          });
      },
      output: prepared.output,
      resultUrl: (id) => this.helper.buildVideoIngredientUrl(id),
      runProvider: async (ingredientId, continuationId) => {
        accepted = await this.submit(
          job,
          ingredientId,
          continuationId,
          attempts,
        );
        return accepted;
      },
    });
    return { ...pending, provider: accepted?.provider ?? prepared.provider };
  }

  private submit(
    job: WorkflowVideoJob,
    ingredientId: string,
    continuationId: string,
    attempts: SubmissionAttemptOutcome[],
  ): Promise<AcceptedVideo> {
    const { input, prepared, quote } = job;
    const { organizationId } = job.context;
    const preparedFalDispatch =
      prepared.provider === 'fal'
        ? { ...prepared.preparedFalDispatch, input }
        : undefined;
    const native: DispatchVideoGenerationParams = {
      apiKeyOverride: job.apiKey,
      height: 0,
      idempotencyKey: `video-generation-${ingredientId}`,
      model: prepared.model,
      modelProvider: prepared.provider,
      organizationId,
      preparedFalDispatch,
      prompt: prepared.output.generationPrompt ?? '',
      promptParams: input,
      width: 0,
      workflowContinuationId: continuationId,
    };
    const routed = quote?.routedDispatch;
    if (!quote || !routed) return this.attempt(native, attempts);
    return dispatchRoutedVideo({
      hasOwnKey: Boolean(job.apiKey),
      ingredientId,
      logger: this.logger,
      model: prepared.model,
      nativeInput: input,
      organizationId,
      preparedFalDispatch,
      prisma: this.prisma,
      quote,
      routed,
      submit: async (offerParams, target) => {
        await bindContinuationToOffer(this.prisma, {
          continuationId,
          organizationId,
          provider: target.provider,
          providerCostUsd:
            'providerCostUsd' in target
              ? target.providerCostUsd
              : quote.providerCostUsd,
        });
        return this.attempt({ ...native, ...offerParams }, attempts);
      },
    });
  }

  private async attempt(
    params: DispatchVideoGenerationParams,
    attempts: SubmissionAttemptOutcome[],
  ): Promise<AcceptedVideo> {
    const attempt: SubmissionAttemptOutcome = { started: false };
    attempts.push(attempt);
    try {
      const result = await this.providers.dispatch({
        ...params,
        onProviderSubmissionStarted: () => {
          attempt.started = true;
        },
      });
      if (!result.externalId)
        throw new BusinessLogicException(
          'The provider returned no accepted video job',
        );
      return { ...result, externalId: result.externalId };
    } catch (error: unknown) {
      attempt.error = error;
      throw error;
    }
  }
}
