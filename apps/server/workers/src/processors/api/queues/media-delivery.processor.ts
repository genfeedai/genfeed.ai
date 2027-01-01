import { MediaDerivativePreparationService } from '@api/services/media-urls/media-derivative-preparation.service';
import type { MediaDeliveryJobData } from '@genfeedai/contracts/interfaces';
import { MEDIA_DELIVERY_QUEUE } from '@genfeedai/contracts/queue';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { DelayedError, type Job } from 'bullmq';

const TILE_RETRY_DELAY_MS = 15_000;

@Processor(MEDIA_DELIVERY_QUEUE, { concurrency: 8 })
export class MediaDeliveryProcessor extends WorkerHost {
  private isEncodingTile = false;

  constructor(private readonly preparation: MediaDerivativePreparationService) {
    super();
  }

  async process(job: Job<MediaDeliveryJobData>, token?: string): Promise<void> {
    if (job.data.purpose !== 'public-tile') {
      await this.preparation.process(job.data);
      return;
    }
    // A tile copy is the one encode on this queue. One runs at a time, and the
    // next goes back to wait without using up an attempt, so a run of them
    // never takes the slots the full copies need.
    if (this.isEncodingTile) {
      await job.moveToDelayed(Date.now() + TILE_RETRY_DELAY_MS, token);
      throw new DelayedError();
    }
    this.isEncodingTile = true;
    try {
      await this.preparation.process(job.data);
    } finally {
      this.isEncodingTile = false;
    }
  }
}
