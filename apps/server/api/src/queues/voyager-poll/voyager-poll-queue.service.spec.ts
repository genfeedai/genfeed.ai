import {
  FakeBullQueue,
  type FakeJobState,
} from '@api/queues/fake-bullmq-queue';
import { VoyagerPollQueueService } from '@api/queues/voyager-poll/voyager-poll-queue.service';
import type { LoggerService } from '@libs/logger/logger.service';

const logger = { log: vi.fn(), warn: vi.fn() } as unknown as LoggerService;

function setup() {
  const queue = new FakeBullQueue();
  const service = new VoyagerPollQueueService(queue.asQueue(), logger);
  return { queue, service };
}

const data = {
  externalId: 'job_1',
  ingredientId: 'ing-1',
  organizationId: 'org-1',
};
const jobId = 'voyager-poll-ing-1-1';

describe('VoyagerPollQueueService', () => {
  it('enqueues a poll when none exists', async () => {
    const { queue, service } = setup();

    await service.schedule(data);

    expect(queue.liveJobIds()).toEqual([jobId]);
  });

  for (const state of ['waiting', 'delayed', 'active'] as FakeJobState[]) {
    it(`leaves a live ${state} job alone`, async () => {
      const { queue, service } = setup();
      queue.seed(jobId, state);

      const id = await service.schedule(data);

      expect(id).toBe(jobId);
      expect(queue.stateOf(jobId)).toBe(state);
    });
  }

  it('re-enqueues when a finished job is still retained under the id', async () => {
    const { queue, service } = setup();
    queue.seed(jobId, 'completed');

    await service.schedule(data);

    expect(queue.liveJobIds()).toEqual([jobId]);
  });

  it('gives each attempt its own job id', async () => {
    const { queue, service } = setup();

    await service.schedule({ ...data, attempt: 2 });

    expect(queue.liveJobIds()).toEqual(['voyager-poll-ing-1-2']);
  });
});
