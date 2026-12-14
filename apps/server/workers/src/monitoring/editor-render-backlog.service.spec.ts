import type { PutMetricDataCommandInput } from '@aws-sdk/client-cloudwatch';
import type { ConfigService } from '@workers/config/config.service';
import { EditorRenderBacklogService } from '@workers/monitoring/editor-render-backlog.service';

const world = vi.hoisted(() => ({
  connections: [] as unknown[],
  isRedisDown: false,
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
    constructor(
      private readonly name: string,
      options: { connection: unknown },
    ) {
      world.connections.push(options.connection);
    }

    async close() {}

    async getJobCountByTypes(...states: string[]) {
      if (world.isRedisDown) {
        throw new Error('Connection is closed.');
      }
      const counts = world.queues[this.name] ?? {};
      return states.reduce((total, state) => total + (counts[state] ?? 0), 0);
    }
  },
}));

const serviceIn = (
  environment: { isProduction: boolean },
  settings: Record<string, string> = {},
) =>
  new EditorRenderBacklogService({
    get: (key: string) => settings[key],
    isProduction: environment.isProduction,
  } as unknown as ConfigService);

describe('EditorRenderBacklogService', () => {
  beforeEach(() => {
    world.connections = [];
    world.isRedisDown = false;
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

    await serviceIn({ isProduction: true }).publishBacklog();

    expect(world.published).toEqual([
      ['Genfeed/Queues', 'EditorRenderBacklog', backlog],
    ]);
  });

  it('publishes nothing outside production', async () => {
    await serviceIn({ isProduction: false }).publishBacklog();

    expect(world.published).toEqual([]);
  });

  it('reads the Redis the editor worker takes its jobs from', async () => {
    await serviceIn(
      { isProduction: true },
      {
        REDIS_QUEUE_DB: '4',
        REDIS_QUEUE_URL: 'redis://queue.internal:6380',
        REDIS_URL: 'redis://cache.internal:6379',
      },
    ).publishBacklog();

    expect(world.connections).toEqual([
      expect.objectContaining({ db: 4, host: 'queue.internal', port: 6380 }),
    ]);
  });

  it('fails instead of reporting an idle queue when Redis is gone', async () => {
    world.isRedisDown = true;

    await expect(
      serviceIn({ isProduction: true }).publishBacklog(),
    ).rejects.toThrow('Connection is closed.');
    expect(world.published).toEqual([]);
  });
});
