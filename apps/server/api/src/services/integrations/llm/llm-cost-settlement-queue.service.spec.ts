import { LlmCostSettlementQueueService } from '@api/services/integrations/llm/llm-cost-settlement-queue.service';
import type { LlmCostSettlementJobData } from '@genfeedai/contracts/queue';
import type { JobsOptions, Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';

interface EnqueuedJob {
  data: LlmCostSettlementJobData;
  name: string;
  opts: JobsOptions;
}

describe('LlmCostSettlementQueueService', () => {
  it('enqueues provider cost settlement with bounded failed-job retention', async () => {
    const enqueued: EnqueuedJob[] = [];
    const queue = {
      add: async (
        name: string,
        data: LlmCostSettlementJobData,
        opts: JobsOptions,
      ) => {
        enqueued.push({ data, name, opts });
        return { id: opts.jobId };
      },
    } as unknown as Queue<LlmCostSettlementJobData>;

    const service = new LlmCostSettlementQueueService(queue);
    const input: LlmCostSettlementJobData = {
      completionTokens: 120,
      isByok: false,
      latencyMs: 450,
      model: 'openai/gpt-5',
      organizationId: 'org-1',
      promptTokens: 300,
      provider: 'openrouter',
      vendorCostMicros: 2500,
      workflowLedgerId: 'ledger-1',
    };

    await service.enqueue(input);

    expect(enqueued).toEqual([
      {
        data: input,
        name: 'settle-provider-cost',
        opts: {
          attempts: 100,
          backoff: { delay: 30_000, type: 'fixed' },
          jobId: 'ledger-1',
          removeOnComplete: 1000,
          removeOnFail: { age: 30 * 24 * 3600, count: 5000 },
        },
      },
    ]);
  });
});
