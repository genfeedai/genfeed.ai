import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import { VoyagerPollQueueService } from '@api/queues/voyager-poll/voyager-poll-queue.service';
import { ByokService } from '@api/services/byok/byok.service';
import { VoyagerService } from '@api/services/integrations/voyager/voyager.service';
import {
  ByokProvider,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import {
  VOYAGER_POLL_MAX_ATTEMPTS,
  VOYAGER_POLL_QUEUE,
  type VoyagerPollJobData,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

/**
 * Finishes a Voyager video job the API already accepted. The job id is saved
 * on the ingredient before this job exists, so a restart or deploy between
 * submission and completion resumes the same paid job here rather than losing
 * it. The job runs on the organization's own Voyager key, read again here.
 */
@Processor(VOYAGER_POLL_QUEUE, {
  concurrency: 5,
  limiter: { duration: 60_000, max: 60 },
})
export class VoyagerPollProcessor extends WorkerHost {
  private readonly logContext = VoyagerPollProcessor.name;

  constructor(
    private readonly byok: ByokService,
    private readonly ingredients: IngredientsService,
    private readonly logger: LoggerService,
    private readonly pollQueue: VoyagerPollQueueService,
    private readonly voyager: VoyagerService,
    private readonly webhooks: WebhooksService,
  ) {
    super();
  }

  async process(job: Job<VoyagerPollJobData>): Promise<void> {
    const { data } = job;
    const ingredient = await this.ingredients.findOneSelect(
      {
        id: data.ingredientId,
        isDeleted: false,
        organizationId: data.organizationId,
      },
      { status: true, generationError: true },
    );
    if (
      !ingredient ||
      (ingredient.status !== IngredientStatus.PROCESSING &&
        !(
          ingredient.status === IngredientStatus.FAILED &&
          ingredient.generationError === INGREDIENT_PROCESSING_TIMEOUT_ERROR
        ))
    ) {
      return;
    }

    let apiKey: string | undefined;
    try {
      apiKey = (
        await this.byok.lookupApiKey(data.organizationId, ByokProvider.VOYAGER)
      )?.apiKey;
    } catch (error: unknown) {
      // A failed lookup is not a missing key: poll again later instead of
      // failing an accepted generation.
      this.logger.warn(`${this.logContext}: BYOK key lookup failed`, {
        error,
        ingredientId: data.ingredientId,
      });
      await this.pollAgainOrTimeOut(data);
      return;
    }
    if (!apiKey) {
      await this.pollAgainOrTimeOut(data);
      return;
    }

    let read: Awaited<ReturnType<VoyagerService['readJob']>>;
    try {
      read = await this.voyager.readJob(data.externalId, apiKey);
    } catch (error: unknown) {
      // The key was refused or the read was malformed; the job may still be
      // running, so the attempt budget decides when to give up.
      this.logger.warn(`${this.logContext}: job read failed`, {
        error,
        ingredientId: data.ingredientId,
      });
      await this.pollAgainOrTimeOut(data);
      return;
    }

    if (read.state === 'completed') {
      await this.webhooks.processMediaForIngredient(
        data.ingredientId,
        IngredientCategory.VIDEO,
        read.outputUrl,
        data.externalId,
      );
      return;
    }

    if (read.state === 'failed') {
      await this.webhooks.handleFailedGenerationForIngredient(
        data.ingredientId,
        read.reason,
      );
      this.logger.error(`${this.logContext}: generation failed`, {
        ingredientId: data.ingredientId,
        reason: read.reason,
      });
      return;
    }

    await this.pollAgainOrTimeOut(data);
  }

  private async pollAgainOrTimeOut(data: VoyagerPollJobData): Promise<void> {
    if (data.attempt >= VOYAGER_POLL_MAX_ATTEMPTS) return;
    await this.pollQueue.schedule({ ...data, attempt: data.attempt + 1 });
  }
}
