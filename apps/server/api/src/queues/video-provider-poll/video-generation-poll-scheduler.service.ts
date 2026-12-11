import type { VideoGenerationProviderResult } from '@api/collections/videos/services/video-generation.types';
import { HiggsFieldPollQueueService } from '@api/queues/higgsfield-poll/higgsfield-poll-queue.service';
import { ReplicatePollQueueService } from '@api/queues/replicate-poll/replicate-poll-queue.service';
import { VideoProviderPollQueueService } from '@api/queues/video-provider-poll/video-provider-poll-queue.service';
import { VoyagerPollQueueService } from '@api/queues/voyager-poll/voyager-poll-queue.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

interface AcceptedVideoTarget {
  ingredientId: string;
  organizationId: string;
  isByok: boolean;
  outputIndex?: number;
}

/** Owns the accepted-request handoff; failed queue writes remain recoverable. */
@Traced()
@Injectable()
export class VideoGenerationPollSchedulerService {
  constructor(
    private readonly replicate: ReplicatePollQueueService,
    private readonly higgsfield: HiggsFieldPollQueueService,
    private readonly voyager: VoyagerPollQueueService,
    private readonly providers: VideoProviderPollQueueService,
    private readonly logger: LoggerService,
  ) {}

  async schedule(
    generation: VideoGenerationProviderResult & { externalId: string },
    target: AcceptedVideoTarget,
  ): Promise<void> {
    if (generation.completion !== 'polling') return;
    const common = {
      externalId: generation.externalId,
      ingredientId: target.ingredientId,
      organizationId: target.organizationId,
    };
    try {
      switch (generation.provider) {
        case 'replicate':
          await this.replicate.schedule({
            ...common,
            category: IngredientCategory.VIDEO,
            ...(target.isByok ? { isByok: true } : {}),
            ...(target.outputIndex === undefined
              ? {}
              : { outputIndex: target.outputIndex }),
          });
          return;
        case 'higgsfield':
          await this.higgsfield.schedule(common);
          return;
        case 'voyager':
          await this.voyager.schedule(common);
          return;
        default:
          await this.providers.schedule({
            ...common,
            provider: generation.provider,
            isByok: target.isByok,
          });
      }
    } catch (error: unknown) {
      this.logger.error(
        'Accepted video polling enqueue failed; recovery sweep will resume it',
        error,
        { ...common, provider: generation.provider },
      );
    }
  }
}
