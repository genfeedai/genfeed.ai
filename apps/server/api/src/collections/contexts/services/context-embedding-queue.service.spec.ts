import { ContextEmbeddingQueueService } from '@api/collections/contexts/services/context-embedding-queue.service';
import type { ContextEmbeddingJobData } from '@genfeedai/contracts/queue';
import type { Queue } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

describe('durable context embedding queue transport', () => {
  it('offers only bounded identity while the database owns retry attempts', async () => {
    const queue = { add: vi.fn().mockResolvedValue({}) };
    const service = new ContextEmbeddingQueueService(
      queue as unknown as Queue<ContextEmbeddingJobData>,
    );
    await service.enqueue({
      jobId: 'durable-id',
      organizationId: 'org',
      generation: 2,
    });
    expect(queue.add).toHaveBeenCalledExactlyOnceWith(
      'embed',
      { jobId: 'durable-id', organizationId: 'org', generation: 2 },
      {
        attempts: 1,
        jobId: 'context-embedding-durable-id-2',
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  });
  it('offers a committed batch in order with the same deduplicated identities', async () => {
    const queue = { addBulk: vi.fn().mockResolvedValue([]) };
    const service = new ContextEmbeddingQueueService(
      queue as unknown as Queue<ContextEmbeddingJobData>,
    );
    const jobs = ['first', 'second'].map((jobId) => ({
      jobId,
      organizationId: 'org',
      generation: 2,
    }));
    await service.enqueueMany(jobs);
    expect(queue.addBulk).toHaveBeenCalledExactlyOnceWith(
      jobs.map((data) => ({
        name: 'embed',
        data,
        opts: {
          attempts: 1,
          jobId: `context-embedding-${data.jobId}-2`,
          removeOnComplete: true,
          removeOnFail: true,
        },
      })),
    );
  });
});
