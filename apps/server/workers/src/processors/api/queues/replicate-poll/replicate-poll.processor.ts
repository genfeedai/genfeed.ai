import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { Models3dBuildService } from '@api/endpoints/v1/models3d/services/models3d-build.service';
import { isAllowedReplicateOutputUrl } from '@api/endpoints/webhooks/replicate/webhooks.replicate.constants';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import { ReplicatePollQueueService } from '@api/queues/replicate-poll/replicate-poll-queue.service';
import { ByokService } from '@api/services/byok/byok.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { ByokProvider, IngredientStatus } from '@genfeedai/contracts';
import {
  REPLICATE_POLL_MAX_ATTEMPTS,
  REPLICATE_POLL_QUEUE,
  type ReplicatePollJobData,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

@Processor(REPLICATE_POLL_QUEUE, {
  concurrency: 5,
  limiter: { duration: 60_000, max: 60 },
})
export class ReplicatePollProcessor extends WorkerHost {
  private readonly logContext = ReplicatePollProcessor.name;

  constructor(
    private readonly byok: ByokService,
    private readonly ingredients: IngredientsService,
    private readonly logger: LoggerService,
    private readonly models3dBuild: Models3dBuildService,
    private readonly pollQueue: ReplicatePollQueueService,
    private readonly replicate: ReplicateService,
    private readonly webhooks: WebhooksService,
  ) {
    super();
  }

  async process(job: Job<ReplicatePollJobData>): Promise<void> {
    const ingredient = await this.ingredients.findOneSelect(
      {
        id: job.data.ingredientId,
        isDeleted: false,
        organizationId: job.data.organizationId,
      },
      { generationError: true, status: true },
    );
    const isProcessingTimeout =
      ingredient?.status === IngredientStatus.FAILED &&
      ingredient.generationError === INGREDIENT_PROCESSING_TIMEOUT_ERROR;
    if (
      !ingredient ||
      (ingredient.status !== IngredientStatus.PROCESSING &&
        !isProcessingTimeout)
    ) {
      return;
    }

    let apiKeyOverride: string | undefined;
    if (job.data.isByok) {
      let byokKey: Awaited<ReturnType<ByokService['lookupApiKey']>>;
      try {
        byokKey = await this.byok.lookupApiKey(
          job.data.organizationId,
          ByokProvider.REPLICATE,
        );
      } catch (error: unknown) {
        // A failed lookup is not a missing key: poll again later instead of
        // failing an accepted generation.
        this.logger.warn(`${this.logContext}: BYOK key lookup failed`, {
          error,
          externalId: job.data.externalId,
          ingredientId: job.data.ingredientId,
        });
        await this.pollAgainOrTimeOut(job.data, isProcessingTimeout);
        return;
      }
      apiKeyOverride = byokKey?.apiKey;
      if (!apiKeyOverride) {
        if (isProcessingTimeout) {
          this.logger.warn(
            `${this.logContext}: timed-out provider outcome is unconfirmed without its BYOK key; retain funding`,
            {
              ingredientId: job.data.ingredientId,
              organizationId: job.data.organizationId,
            },
          );
          return;
        }
        await this.webhooks.handleFailedGenerationForIngredient(
          job.data.ingredientId,
          'The Replicate key that started this generation is no longer available',
        );
        await this.abandonChain(job.data);
        return;
      }
    }

    const prediction = (await this.replicate.getPrediction(
      job.data.externalId,
      apiKeyOverride,
    )) as Record<string, unknown>;
    const status =
      typeof prediction.status === 'string' ? prediction.status : '';
    const hasCompleted = status === 'succeeded' || status === 'completed';
    const isExpectedFailure =
      status === 'failed' ||
      status === 'canceled' ||
      status === 'cancelled' ||
      status === 'aborted';
    if (
      status === 'starting' ||
      status === 'processing' ||
      status === 'queued' ||
      (isProcessingTimeout && !hasCompleted && !isExpectedFailure)
    ) {
      await this.pollAgainOrTimeOut(job.data, isProcessingTimeout);
      return;
    }

    const output = this.resolveOutput(
      prediction.output,
      job.data.outputIndex,
      job.data.outputKey,
    );
    if (hasCompleted && output) {
      const storedExternalId =
        job.data.outputIndex === undefined
          ? job.data.externalId
          : `${job.data.externalId}_${job.data.outputIndex}`;
      await this.webhooks.processMediaForIngredient(
        job.data.ingredientId,
        job.data.category,
        output,
        storedExternalId,
      );
      await this.continueChain(job.data);
      return;
    }

    const fallback = hasCompleted
      ? 'Replicate completed without an allowed media output'
      : 'Replicate generation did not complete';
    const reason =
      typeof prediction.error === 'string' ? prediction.error : fallback;
    await this.webhooks.handleFailedGenerationForIngredient(
      job.data.ingredientId,
      reason,
    );
    await this.abandonChain(job.data);

    if (hasCompleted) {
      this.logger.error(
        `${this.logContext}: completed prediction has no allowed output`,
        {
          outputShape: this.describeOutputShape(prediction.output),
          providerStatus: status,
        },
      );
    } else if (isExpectedFailure) {
      this.logger.warn(
        `${this.logContext}: prediction ended without a result`,
        {
          providerStatus: status,
        },
      );
    } else {
      this.logger.error(`${this.logContext}: unexpected prediction status`, {
        providerStatus: 'unknown',
      });
    }
  }

  private async pollAgainOrTimeOut(
    data: ReplicatePollJobData,
    isProcessingTimeout: boolean,
  ): Promise<void> {
    if (data.attempt >= REPLICATE_POLL_MAX_ATTEMPTS) {
      if (isProcessingTimeout) {
        this.logger.warn(
          `${this.logContext}: provider outcome remains unconfirmed at the polling ceiling; retain funding`,
          {
            ingredientId: data.ingredientId,
            organizationId: data.organizationId,
          },
        );
        return;
      }
      await this.webhooks.handleFailedGenerationForIngredient(
        data.ingredientId,
        'Replicate polling timed out',
      );
      await this.abandonChain(data);
      return;
    }
    await this.pollQueue.schedule({ ...data, attempt: data.attempt + 1 });
  }

  /**
   * A 3D render's angle sheet chains into the GLB build. The build starts only
   * once the sheet is stored, and a failure there never fails the sheet.
   */
  private async continueChain(data: ReplicatePollJobData): Promise<void> {
    if (data.chain?.kind !== 'models3d-build') return;
    try {
      const sheet = await this.ingredients.findOneSelect(
        { id: data.ingredientId, isDeleted: false },
        { status: true },
      );
      if (sheet?.status === IngredientStatus.GENERATED) {
        await this.models3dBuild.startBuild(data.ingredientId);
      } else {
        await this.models3dBuild.abandonBuild(data.ingredientId);
      }
    } catch (error: unknown) {
      this.logger.error(`${this.logContext}: chained build failed`, {
        error,
        ingredientId: data.ingredientId,
      });
    }
  }

  /** Refunds the funded GLB build of a render whose angle sheet failed. */
  private async abandonChain(data: ReplicatePollJobData): Promise<void> {
    if (data.chain?.kind !== 'models3d-build') return;
    try {
      await this.models3dBuild.abandonBuild(data.ingredientId);
    } catch (error: unknown) {
      this.logger.error(`${this.logContext}: abandoning build failed`, {
        error,
        ingredientId: data.ingredientId,
      });
    }
  }

  /** JSON type and URL hostnames of a provider output, without paths or query strings. */
  private describeOutputShape(output: unknown): {
    hostnames: string[];
    outputType: string;
  } {
    const values = Array.isArray(output) ? output : [output];
    const hostnames = values.flatMap((value) => {
      if (typeof value !== 'string') return [];
      try {
        return [new URL(value).hostname];
      } catch {
        return [];
      }
    });
    return {
      hostnames: [...new Set(hostnames)],
      outputType: Array.isArray(output)
        ? `array(${output.length}) of ${[
            ...new Set(output.map((value) => typeof value)),
          ].join('|')}`
        : output === null
          ? 'null'
          : typeof output,
    };
  }

  private resolveOutput(
    output: unknown,
    outputIndex?: number,
    outputKey?: string,
  ): string | undefined {
    if (outputKey) {
      const file =
        output !== null && typeof output === 'object' && !Array.isArray(output)
          ? (output as Record<string, unknown>)[outputKey]
          : undefined;
      return isAllowedReplicateOutputUrl(file) ? file : undefined;
    }
    const candidate = Array.isArray(output)
      ? output[outputIndex ?? 0]
      : outputIndex === undefined
        ? output
        : undefined;
    return isAllowedReplicateOutputUrl(candidate) ? candidate : undefined;
  }
}
