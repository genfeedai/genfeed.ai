import {
  ALL_QUEUE_NAMES,
  SCHEDULED_PUBLISH_QUEUE,
} from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { QueueHealthAlertNotifierService } from '@workers/monitoring/queue-health-alert-notifier.service';
import { QueueHealthMonitorService } from '@workers/monitoring/queue-health-monitor.service';
import { QueueMetricsService } from '@workers/monitoring/queue-metrics.service';
import { createMonitoringRedis } from '@workers/monitoring/queue-monitoring-redis.testing';

type StoredJob = {
  data?: unknown;
  opts?: { delay?: number };
  state: string;
  timestamp: number;
};
type Metric = {
  Dimensions: Array<{ Name: string; Value: string }>;
  MetricName: string;
  Value: number;
};

/** What BullMQ holds and what CloudWatch received. */
const outside = vi.hoisted(() => ({
  closed: [] as string[],
  isClientOpen: true,
  jobs: new Map<string, unknown[]>(),
  onRead: (_queue: string, _states: string[]): void => {},
  onSend: (): void => {},
  opened: [] as string[],
  sent: [] as Array<{ MetricData: unknown[]; Namespace: string }>,
}));

vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: class {
    destroy() {
      outside.isClientOpen = false;
    }
    async send({ input }: { input: (typeof outside.sent)[number] }) {
      outside.onSend();
      outside.sent.push(input);
    }
  },
  PutMetricDataCommand: class {
    constructor(readonly input: unknown) {}
  },
}));

vi.mock('bullmq', () => ({
  Queue: class {
    constructor(readonly name: string) {
      outside.opened.push(name);
    }
    async close() {
      outside.closed.push(this.name);
    }
    private read(states: string[]) {
      outside.onRead(this.name, states);
      return ((outside.jobs.get(this.name) ?? []) as StoredJob[]).filter(
        ({ state }) => states.includes(state),
      );
    }
    async getJobCounts(...states: string[]) {
      return Object.fromEntries(
        states.map((state) => [state, this.read([state]).length]),
      );
    }
    async getJobs(states: string[], start: number, end: number) {
      return this.read(states)
        .sort((one, other) => one.timestamp - other.timestamp)
        .slice(start, end + 1);
    }
    toKey(suffix: string) {
      return `bull:${this.name}:${suffix}`;
    }
  },
}));

const NOW = Date.parse('2026-08-12T00:00:00.000Z');
const SECOND = 1000;
const HOUR = 3600 * SECOND;
const WEBHOOK = 'https://alerts.example/hook';
const WORKFLOW = 'workflow-execution';
const DELIVERY = 'notification-delivery';

/** Workers on one Redis; `alerts` are the texts the webhook accepted. */
function createWorld() {
  const redis = createMonitoringRedis();
  const logger = createMockLogger();
  const alerts: string[] = [];
  const config = {
    get: () => undefined,
    isProduction: true,
    queueHealthAlertThrottleMs: HOUR,
    queueHealthAlertWebhookUrl: WEBHOOK,
    queueHealthMaxFailed: 25,
    queueHealthMaxOldestWaitingAgeSeconds: 900,
    queueHealthMaxWaiting: 100,
  };
  const world = {
    alerts,
    config,
    isRedisUp: true,
    logger,
    onAlert: (_text: string): number => 200,
    redis,
  };
  vi.stubGlobal('fetch', async (_url: string, { body }: { body: string }) => {
    const { text } = JSON.parse(body) as { text: string };
    const status = world.onAlert(text);
    if (status === 200) alerts.push(text);
    return new Response(null, { status });
  });
  const createWorker = () =>
    new QueueMetricsService(
      config as never,
      {
        getPublisher: () => (world.isRedisUp ? redis.client : null),
      } as never,
      logger,
      new QueueHealthMonitorService(
        config as never,
        logger,
        new QueueHealthAlertNotifierService(config as never, logger),
      ),
    );
  return Object.assign(world, { createWorker, service: createWorker() });
}

const fill = (queue: string, count: number, job: Partial<StoredJob> = {}) => {
  outside.jobs.set(queue, [
    ...(outside.jobs.get(queue) ?? []),
    ...Array.from({ length: count }, () => ({
      state: 'waiting',
      timestamp: NOW,
      ...job,
    })),
  ]);
};

/** Adds BullMQ events of a queue, as its event stream holds them. */
const happen = (
  { redis }: ReturnType<typeof createWorld>,
  queue: string,
  event: string,
  jobIds: string[],
  at = NOW,
) => {
  const key = `bull:${queue}:events`;
  redis.streams.set(key, [
    ...(redis.streams.get(key) ?? []),
    ...jobIds.map((jobId, index): [string, string[]] => [
      `${at}-${index}`,
      ['event', event, 'jobId', jobId],
    ]),
  ]);
};

const storedSnapshot = (
  { redis }: ReturnType<typeof createWorld>,
  queue: string,
) =>
  JSON.parse(
    String(
      redis.get(`genfeed:monitoring:queue-health:snapshot:${queue}`) ?? 'null',
    ),
  );

/** The metrics of the last report with exactly these dimension values. */
const metrics = (...dimensions: string[]) =>
  Object.fromEntries(
    ((outside.sent.at(-1)?.MetricData ?? []) as Metric[])
      .filter(
        ({ Dimensions }) =>
          Dimensions.map(({ Value }) => Value).join() ===
          ['workers', ...dimensions].join(),
      )
      .map(({ MetricName, Value }) => [MetricName, Value]),
  );

describe('QueueMetricsService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    Object.assign(outside, {
      closed: [],
      isClientOpen: true,
      jobs: new Map(),
      onRead: () => {},
      onSend: () => {},
      opened: [],
      sent: [],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('stores the state of every queue', async () => {
    const world = createWorld();

    await world.service.publishQueueMetrics();

    for (const queueName of ALL_QUEUE_NAMES)
      expect(storedSnapshot(world, queueName)).toMatchObject({ queueName });
  });

  it('stores counts, age and recent events, but nothing a job carries', async () => {
    const world = createWorld();
    const data = { secret: 'must-not-leak' };
    fill(WORKFLOW, 3, { data, timestamp: NOW - 60 * SECOND });
    fill(WORKFLOW, 1, {
      data,
      state: 'prioritized',
      timestamp: NOW - 90 * SECOND,
    });
    for (const [state, count] of [
      ['active', 7],
      ['delayed', 6],
      ['failed', 5],
    ] as const)
      fill(WORKFLOW, count, { data, state, timestamp: 0 });
    happen(world, WORKFLOW, 'failed', ['old'], NOW - 5 * 60 * SECOND - 1);
    happen(world, WORKFLOW, 'failed', ['job-1']);
    happen(world, WORKFLOW, 'completed', ['job-2']);
    happen(world, WORKFLOW, 'stalled', ['job-3']);

    await world.service.publishQueueMetrics();

    expect(storedSnapshot(world, WORKFLOW)).toEqual({
      active: 7,
      capturedAt: '2026-08-12T00:00:00.000Z',
      delayed: 6,
      failed: 5,
      failedEvents: 1,
      oldestWaitingAgeSeconds: 90,
      queueName: WORKFLOW,
      stalledEvents: 1,
      stalledJobIds: ['job-3'],
      waiting: 4,
    });
    expect(
      JSON.stringify([
        world.alerts,
        outside.sent,
        world.logger.warn.mock.calls,
      ]),
    ).not.toContain('must-not-leak');
  });

  it('alerts with every limit that is exceeded, then tells when it is over', async () => {
    const world = createWorld();
    fill(WORKFLOW, 101, { timestamp: NOW - 901 * SECOND });
    happen(
      world,
      WORKFLOW,
      'failed',
      Array.from({ length: 26 }, (_, index) => `job-${index}`),
    );

    await world.service.publishQueueMetrics();
    expect(world.alerts).toEqual([
      expect.stringMatching(
        /BREACHED\] workflow-execution .*thresholds: waiting=101 \(max 100\), oldest-waiting-age-seconds=901 \(max 900\), failed=26 \(max 25\)/,
      ),
    ]);

    outside.jobs.clear();
    vi.setSystemTime(NOW + 10 * 60 * SECOND);
    await world.service.publishQueueMetrics();
    expect(world.alerts.slice(1)).toEqual([
      expect.stringContaining('RECOVERED] workflow-execution'),
    ]);
  });

  it.each([
    ['has just become due', 1, 0],
    ['is really stuck', 901, 1],
  ])(
    'counts the wait of an hourly job that %s from when it was due',
    async (_, waited, alerts) => {
      const world = createWorld();
      // Created when the previous run fired, to run one hour later.
      fill(WORKFLOW, 1, {
        opts: { delay: HOUR },
        timestamp: NOW - HOUR - waited * SECOND,
      });

      await world.service.publishQueueMetrics();

      expect(storedSnapshot(world, WORKFLOW).oldestWaitingAgeSeconds).toBe(
        waited,
      );
      expect(world.alerts).toHaveLength(alerts);
    },
  );

  it('sends the totals of all queues a worker serves', async () => {
    const world = createWorld();
    fill(WORKFLOW, 2, { timestamp: NOW - 60 * SECOND });
    fill(DELIVERY, 3, { timestamp: NOW - 30 * SECOND });
    // `default` has no consumer: its oldest job would hold the alarm forever.
    fill('default', 345, { timestamp: NOW - 6_005_399 * SECOND });
    happen(world, WORKFLOW, 'failed', ['job-1']);
    happen(world, DELIVERY, 'failed', ['job-2']);
    happen(world, DELIVERY, 'stalled', ['job-3', 'job-4']);

    await world.service.publishQueueMetrics();

    expect(outside.sent.map(({ Namespace }) => Namespace)).toEqual([
      'Genfeed/Queues',
    ]);
    expect(metrics()).toEqual({
      FailedJobs5m: 2,
      Heartbeat: 1,
      OldestWaitingAgeSeconds: 60,
      StalledJobs5m: 2,
      WaitingJobs: 5,
    });
    // The queue without a consumer is still named, only not alarmed on.
    expect(metrics('default')).toEqual({
      OldestWaitingAgeSeconds: 6_005_399,
      WaitingJobs: 345,
    });
    expect(metrics(DELIVERY)).toEqual({
      OldestWaitingAgeSeconds: 30,
      StalledJobs5m: 2,
      WaitingJobs: 3,
    });
    expect(world.alerts).toEqual([]);
  });

  it('names the job and queue of each stall in the log', async () => {
    const world = createWorld();
    happen(world, WORKFLOW, 'stalled', ['job-1', 'job-2']);
    happen(world, DELIVERY, 'stalled', ['']);

    await world.service.publishQueueMetrics();

    const service = 'QueueMetricsService';
    const stalls = world.logger.warn.mock.calls
      .filter(([message]) => message === 'BullMQ job stalled')
      .map(([, context]) => context);
    expect(stalls).toHaveLength(3);
    expect(stalls).toEqual(
      expect.arrayContaining([
        { jobId: 'job-1', queueName: WORKFLOW, service },
        { jobId: 'job-2', queueName: WORKFLOW, service },
        { queueName: DELIVERY, service, stalledEvents: 1 },
      ]),
    );
  });

  describe('publishes waiting per provider', () => {
    const fillPublishes = () => {
      fill(SCHEDULED_PUBLISH_QUEUE, 1, {
        data: { publishProvider: 'twitter' },
      });
      fill(SCHEDULED_PUBLISH_QUEUE, 1, {
        data: { publishProvider: 'twitter' },
        state: 'delayed',
      });
      fill(SCHEDULED_PUBLISH_QUEUE, 1, {
        data: { publishProvider: 'youtube' },
        state: 'prioritized',
      });
      fill(SCHEDULED_PUBLISH_QUEUE, 1, { data: {} });
      fill(SCHEDULED_PUBLISH_QUEUE, 1, {
        data: { publishProvider: 'youtube' },
        state: 'active',
      });
    };

    it('are reported, also those held back', async () => {
      const world = createWorld();
      fillPublishes();

      await world.service.publishQueueMetrics();

      expect(
        ['twitter', 'youtube', 'unknown'].map(
          (provider) =>
            metrics(SCHEDULED_PUBLISH_QUEUE, provider).PublishQueueDepth,
        ),
      ).toEqual([2, 1, 1]);
    });

    it('are left out when they cannot be read', async () => {
      const world = createWorld();
      fillPublishes();
      outside.onRead = (_queue, states) => {
        if (states.length > 1) throw new Error('queue unavailable');
      };

      await world.service.publishQueueMetrics();

      expect(metrics(SCHEDULED_PUBLISH_QUEUE, 'twitter')).toEqual({});
      expect(metrics()).toMatchObject({ Heartbeat: 1 });
    });
  });

  describe('when one part fails', () => {
    it('reports the other queues when a queue cannot be read', async () => {
      const world = createWorld();
      fill(DELIVERY, 101);
      outside.onRead = (queue) => {
        if (queue === WORKFLOW) throw new Error('queue unavailable');
      };

      await world.service.publishQueueMetrics();

      expect(storedSnapshot(world, WORKFLOW)).toBeNull();
      expect(metrics()).toMatchObject({ WaitingJobs: 101 });
      expect(world.alerts).toHaveLength(1);
    });

    it('sends no heartbeat when no queue can be read', async () => {
      const world = createWorld();
      outside.onRead = () => {
        throw new Error('queue unavailable');
      };

      await world.service.publishQueueMetrics();

      expect(outside.sent).toEqual([]);
    });

    it('sends the metrics and the other alerts when an alert fails', async () => {
      const world = createWorld();
      fill(WORKFLOW, 101);
      fill(DELIVERY, 101);
      world.onAlert = (text) => (text.includes(WORKFLOW) ? 500 : 200);

      await world.service.publishQueueMetrics();

      expect(world.alerts).toEqual([expect.stringContaining(DELIVERY)]);
      expect(metrics()).toMatchObject({ WaitingJobs: 202 });
    });

    it('still alerts when CloudWatch is down', async () => {
      const world = createWorld();
      fill(WORKFLOW, 101);
      outside.onSend = () => {
        throw new Error('CloudWatch unavailable');
      };

      await world.service.publishQueueMetrics();

      expect(world.alerts).toHaveLength(1);
    });
  });

  it.each([
    ['outside production', { isProduction: false }, true],
    ['without Redis', {}, false],
  ])('does nothing %s', async (_, config, isRedisUp) => {
    const world = createWorld();
    Object.assign(world.config, config);
    world.isRedisUp = isRedisUp;

    await world.service.publishQueueMetrics();

    expect(outside.opened).toEqual([]);
    expect(outside.sent).toEqual([]);
  });

  it('reports once per five minutes, however many workers run', async () => {
    const world = createWorld();
    const other = world.createWorker();

    await Promise.all([
      world.service.publishQueueMetrics(),
      other.publishQueueMetrics(),
    ]);
    expect(outside.sent).toHaveLength(1);

    vi.setSystemTime(NOW + 5 * 60 * SECOND);
    await other.publishQueueMetrics();
    expect(outside.sent).toHaveLength(2);
  });

  it('opens each queue once and closes everything on shutdown', async () => {
    const world = createWorld();
    await world.service.publishQueueMetrics();
    vi.setSystemTime(NOW + 5 * 60 * SECOND);
    await world.service.publishQueueMetrics();

    await world.service.onModuleDestroy();

    expect(new Set(outside.opened).size).toBe(outside.opened.length);
    expect(outside.opened).toEqual(
      expect.arrayContaining([...ALL_QUEUE_NAMES]),
    );
    expect(outside.closed).toEqual(outside.opened);
    expect(outside.isClientOpen).toBe(false);
  });
});
