import {
  CONTEXT_EMBEDDING_QUEUE,
  type ContextEmbeddingJobData,
} from '@genfeedai/contracts/queue';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

@Traced()
@Injectable()
export class ContextEmbeddingQueueService {
  constructor(
    @InjectQueue(CONTEXT_EMBEDDING_QUEUE)
    private readonly queue: Queue<ContextEmbeddingJobData>,
  ) {}

  async enqueue(data: ContextEmbeddingJobData): Promise<void> {
    await this.queue.add('embed', data, this.options(data));
  }

  /** One transport round trip for a committed batch, in the given order. */
  async enqueueMany(jobs: ContextEmbeddingJobData[]): Promise<void> {
    await this.queue.addBulk(
      jobs.map((data) => ({ name: 'embed', data, opts: this.options(data) })),
    );
  }

  private options(data: ContextEmbeddingJobData) {
    return {
      attempts: 1,
      jobId: `context-embedding-${data.jobId}-${data.generation}`,
      removeOnComplete: true,
      removeOnFail: true,
    };
  }
}
