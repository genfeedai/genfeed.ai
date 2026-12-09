import {
  PLATFORM_SCHEDULE_QUEUE,
  PROVIDER_MODEL_FETCH_TASK,
  PROVIDER_PRICE_SYNC_TASKS,
  type ProviderModelFetchJobData,
  type ProviderPriceSyncProvider,
} from '@genfeedai/contracts/queue';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

const JOB_ID_UNSAFE_CHARACTERS = /[^\w.-]/g;

export interface QueuedProviderPriceSync {
  provider: ProviderPriceSyncProvider;
  jobId: string;
}

/**
 * Runs the provider price import once, on demand, by enqueueing the same task
 * the daily platform schedule fires. The workers own the import; this only
 * hands them the job, so no deploy is needed to refresh prices.
 */
@Traced()
@Injectable()
export class ProviderPriceSyncService {
  constructor(
    @InjectQueue(PLATFORM_SCHEDULE_QUEUE)
    private readonly queue: Queue,
  ) {}

  async enqueue(
    providers: readonly ProviderPriceSyncProvider[],
  ): Promise<QueuedProviderPriceSync[]> {
    const requestedAt = Date.now();

    return Promise.all(
      providers.map(async (provider) => {
        const job = await this.queue.add(
          PROVIDER_PRICE_SYNC_TASKS[provider],
          {},
          {
            attempts: 1,
            jobId: `manual-${PROVIDER_PRICE_SYNC_TASKS[provider]}-${requestedAt}`,
            removeOnComplete: 100,
            removeOnFail: 100,
          },
        );

        return { jobId: String(job.id), provider };
      }),
    );
  }

  /**
   * "Fetch now": queue a read of one provider model by endpoint. The workers
   * record it as a pending registry row; approving it is a separate step.
   */
  async enqueueModelFetch(
    data: ProviderModelFetchJobData,
  ): Promise<{ jobId: string }> {
    const job = await this.queue.add(PROVIDER_MODEL_FETCH_TASK, data, {
      attempts: 1,
      jobId: `manual-${PROVIDER_MODEL_FETCH_TASK}-${data.provider}-${data.endpoint.replaceAll(JOB_ID_UNSAFE_CHARACTERS, '_')}-${Date.now()}`,
      removeOnComplete: 100,
      removeOnFail: 100,
    });
    return { jobId: String(job.id) };
  }
}
