import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import { VideoProviderPollQueueService } from '@api/queues/video-provider-poll/video-provider-poll-queue.service';
import { ByokService } from '@api/services/byok/byok.service';
import { BeatApiService } from '@api/services/integrations/beatapi/beatapi.service';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { FliqService } from '@api/services/integrations/fliq/fliq.service';
import { fliqPollingKey } from '@api/services/integrations/fliq/fliq-video-credential';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { KlingAIService } from '@api/services/integrations/klingai/services/klingai.service';
import {
  ByokProvider,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import {
  VIDEO_PROVIDER_POLL_MAX_ATTEMPTS,
  VIDEO_PROVIDER_POLL_QUEUE,
  type VideoProviderPollJobData,
  type VideoProviderRequestState,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

@Processor(VIDEO_PROVIDER_POLL_QUEUE, {
  concurrency: 5,
  limiter: { duration: 60_000, max: 60 },
})
export class VideoProviderPollProcessor extends WorkerHost {
  constructor(
    private readonly ingredients: IngredientsService,
    private readonly pollQueue: VideoProviderPollQueueService,
    private readonly webhooks: WebhooksService,
    private readonly billing: GenerationBillingService,
    private readonly byok: ByokService,
    private readonly fal: FalService,
    private readonly fliq: FliqService,
    private readonly beatapi: BeatApiService,
    private readonly heygen: HeyGenService,
    private readonly klingai: KlingAIService,
    private readonly logger: LoggerService,
  ) {
    super();
  }

  async process(
    job: Pick<Job<VideoProviderPollJobData>, 'data'>,
  ): Promise<void> {
    const data = job.data;
    const ingredient = await this.ingredients.findOneSelect(
      {
        id: data.ingredientId,
        organizationId: data.organizationId,
        isDeleted: false,
      },
      {
        status: true,
        generationError: true,
        modelUsed: true,
        generationProvider: true,
      },
    );
    if (
      !ingredient ||
      (ingredient.status !== IngredientStatus.PROCESSING &&
        !(
          ingredient.status === IngredientStatus.FAILED &&
          ingredient.generationError === INGREDIENT_PROCESSING_TIMEOUT_ERROR
        ))
    )
      return;
    let result: VideoProviderRequestState;
    try {
      result = await this.read(data, ingredient.generationProvider);
    } catch (error: unknown) {
      this.logger.warn('Accepted video status read failed; retain funding', {
        error,
        ingredientId: data.ingredientId,
      });
      if (data.attempt < VIDEO_PROVIDER_POLL_MAX_ATTEMPTS)
        await this.pollQueue.schedule({ ...data, attempt: data.attempt + 1 });
      return;
    }
    if (result.state === 'completed') {
      if (
        data.provider === 'fal' &&
        result.quantities &&
        ingredient.modelUsed
      ) {
        try {
          await this.billing.recordProviderCompletion({
            ingredientId: data.ingredientId,
            organizationId: data.organizationId,
            provider: 'fal',
            externalId: data.externalId,
            modelKey: ingredient.modelUsed,
            quantities: result.quantities,
          });
        } catch (error: unknown) {
          this.logger.error(
            'Native completion proof persistence failed; retain funding',
            error,
            { ingredientId: data.ingredientId },
          );
        }
      }
      await this.webhooks.processMediaForIngredient(
        data.ingredientId,
        IngredientCategory.VIDEO,
        result.videoUrl,
        data.externalId,
      );
    } else if (result.state === 'failed') {
      await this.webhooks.handleFailedGenerationForIngredient(
        data.ingredientId,
        result.reason,
      );
    } else if (data.attempt < VIDEO_PROVIDER_POLL_MAX_ATTEMPTS) {
      await this.pollQueue.schedule({ ...data, attempt: data.attempt + 1 });
    }
    // A polling ceiling is not a provider failure. The recovery sweep reads it again.
  }

  private async read(
    data: VideoProviderPollJobData,
    binding: unknown,
  ): Promise<VideoProviderRequestState> {
    let apiKey: string | undefined;
    if (data.isByok && data.provider === 'fliq') {
      const credential = await this.byok.lookupRetainedFliqCredential(
        data.organizationId,
      );
      apiKey = fliqPollingKey(binding, credential);
      // Only the submitting key can read the task, so waiting cannot recover it.
      if (!apiKey)
        return {
          state: 'failed',
          reason: 'The Fliq key that started this video is no longer available',
        };
    } else if (data.isByok) {
      if (data.provider !== 'fal' && data.provider !== 'heygen')
        throw new Error('Unsupported BYOK video provider');
      apiKey = (
        await this.byok.lookupApiKey(
          data.organizationId,
          data.provider === 'fal' ? ByokProvider.FAL : ByokProvider.HEYGEN,
        )
      )?.apiKey;
      if (!apiKey) return { state: 'pending' };
    }
    switch (data.provider) {
      case 'fal':
        return this.fal.readVideoRequest(data.externalId, apiKey);
      case 'heygen':
        return this.heygen.readVideoRequest(data.externalId, apiKey);
      case 'fliq':
        return this.fliq.readVideoRequest(data.externalId, apiKey);
      case 'beatapi':
        return this.beatapi.readVideoRequest(data.externalId);
      case 'klingai':
        return this.klingai.readVideoRequest(data.externalId);
      default: {
        const exhaustive: never = data.provider;
        return exhaustive;
      }
    }
  }
}
