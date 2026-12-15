import {
  FakeBullQueue,
  type FakeJobState,
} from '@api/queues/fake-bullmq-queue';
import { ReplicatePollQueueService } from '@api/queues/replicate-poll/replicate-poll-queue.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { REPLICATE_POLL_QUEUE } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';

const logger = createMockLogger();

async function setup() {
  const queue = new FakeBullQueue();

  const module = await Test.createTestingModule({
    providers: [
      ReplicatePollQueueService,
      {
        provide: getQueueToken(REPLICATE_POLL_QUEUE),
        useValue: queue.asQueue(),
      },
      { provide: LoggerService, useValue: logger },
      { provide: PrismaService, useValue: {} },
    ],
  }).compile();
  return { queue, service: module.get(ReplicatePollQueueService) };
}

const data = {
  category: IngredientCategory.IMAGE,
  externalId: 'pred-1',
  ingredientId: 'ing-1',
  organizationId: 'org-1',
};
const jobId = 'replicate-poll-ing-1-1';

describe('ReplicatePollQueueService recovery', () => {
  it('enqueues a poll when none exists', async () => {
    const { queue, service } = await setup();

    await service.schedule(data);

    expect(queue.liveJobIds()).toEqual([jobId]);
  });

  for (const state of ['waiting', 'delayed', 'active'] as FakeJobState[]) {
    it(`leaves a live ${state} job alone`, async () => {
      const { queue, service } = await setup();
      queue.seed(jobId, state);

      const id = await service.schedule(data);

      expect(id).toBe(jobId);
      expect(queue.stateOf(jobId)).toBe(state);
    });
  }

  for (const state of ['completed', 'failed'] as FakeJobState[]) {
    it(`re-enqueues when a ${state} job is still retained under the id`, async () => {
      const { queue, service } = await setup();
      queue.seed(jobId, state);

      await service.schedule(data);

      expect(queue.liveJobIds()).toEqual([jobId]);
    });
  }

  it('applies the progressive delay curve by attempt and honors explicit delay overrides', async () => {
    const { queue, service } = await setup();
    const recordedDelays = new Map<string, number | undefined>();
    const originalAdd = queue.add.bind(queue);
    queue.add = async (name, payload, options) => {
      recordedDelays.set(options.jobId, options.delay);
      return originalAdd(name, payload, options);
    };

    await service.schedule(data);
    await service.schedule({ ...data, attempt: 2 });
    await service.schedule({ ...data, attempt: 3 });
    await service.schedule({ ...data, attempt: 4 });
    await service.schedule({ ...data, attempt: 10 });
    await service.schedule({ ...data, attempt: 11 }, 0);

    expect(recordedDelays.get('replicate-poll-ing-1-1')).toBe(3_000);
    expect(recordedDelays.get('replicate-poll-ing-1-2')).toBe(5_000);
    expect(recordedDelays.get('replicate-poll-ing-1-3')).toBe(10_000);
    expect(recordedDelays.get('replicate-poll-ing-1-4')).toBe(15_000);
    expect(recordedDelays.get('replicate-poll-ing-1-10')).toBe(15_000);
    expect(recordedDelays.get('replicate-poll-ing-1-11')).toBe(0);
  });
});
