import type { PutMetricDataCommandInput } from '@aws-sdk/client-cloudwatch';
import type { RedisService } from '@libs/redis/redis.service';
import type { ConfigService } from '@workers/config/config.service';
import { EditorRenderBacklogService } from '@workers/monitoring/editor-render-backlog.service';

const world = vi.hoisted(() => ({
  published: [] as unknown[],
  queues: {} as Record<string, Record<string, number>>,
}));

vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: class {
    destroy() {}

    async send(command: { input: PutMetricDataCommandInput }) {
      for (const datum of command.input.MetricData ?? []) {
        world.published.push([
          command.input.Namespace,
          datum.MetricName,
          datum.Value,
        ]);
      }
    }
  },
  PutMetricDataCommand: class {
    constructor(readonly input: PutMetricDataCommandInput) {}
  },
}));

vi.mock('bullmq', () => ({
  Queue: class {
    constructor(private readonly name: string) {}

    async close() {}

    async getJobCountByTypes(...states: string[]) {
      const counts = world.queues[this.name] ?? {};
      return states.reduce((total, state) => total + (counts[state] ?? 0), 0);
    }
  },
}));

const serviceIn = (environment: { isProduction: boolean; redis: boolean }) =>
  new EditorRenderBacklogService(
    {
      get: () => undefined,
      isProduction: environment.isProduction,
    } as unknown as ConfigService,
    {
      getPublisher: () => (environment.redis ? {} : null),
    } as unknown as RedisService,
  );

describe('EditorRenderBacklogService', () => {
  beforeEach(() => {
    world.published = [];
    world.queues = {};
  });

  it.each([
    ['an idle queue', { completed: 9, failed: 2 }, 0],
    ['the render that is still running', { active: 1 }, 1],
    ['a render queued with a priority', { prioritized: 1 }, 1],
    [
      'every render not finished yet',
      { active: 1, completed: 5, delayed: 1, prioritized: 2, waiting: 1 },
      5,
    ],
  ])('counts %s', async (_case, counts, backlog) => {
    world.queues = {
      'editor-render': counts,
      'video-processing': { active: 7 },
    };

    await serviceIn({ isProduction: true, redis: true }).publishBacklog();

    expect(world.published).toEqual([
      ['Genfeed/Queues', 'EditorRenderBacklog', backlog],
    ]);
  });

  it('publishes nothing outside production', async () => {
    await serviceIn({ isProduction: false, redis: true }).publishBacklog();

    expect(world.published).toEqual([]);
  });

  it('fails instead of reporting an idle queue when Redis is gone', async () => {
    await expect(
      serviceIn({ isProduction: true, redis: false }).publishBacklog(),
    ).rejects.toThrow('Editor render backlog needs Redis');
    expect(world.published).toEqual([]);
  });
});
