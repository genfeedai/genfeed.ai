import {
  CONSUMED_QUEUE_NAMES,
  type QueueName,
} from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import type {
  OperationalQueueHealthSnapshot,
  QueueHealthNotification,
} from '@workers/monitoring/queue-health.types';
import { QueueHealthMonitorService } from '@workers/monitoring/queue-health-monitor.service';
import { createMonitoringRedis } from '@workers/monitoring/queue-monitoring-redis.testing';

const NOW = Date.parse('2026-10-25T09:25:00.000Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const WORKFLOW = 'workflow-execution';
const DELIVERY = 'notification-delivery';
const incidentKey = (queue: string) =>
  `genfeed:monitoring:queue-health:incident:${queue}`;
const snapshotKey = (queue: string) =>
  `genfeed:monitoring:queue-health:snapshot:${queue}`;

const snapshot = (
  queueName: string,
  overrides: Partial<OperationalQueueHealthSnapshot> = {},
): OperationalQueueHealthSnapshot => ({
  active: 1,
  capturedAt: new Date().toISOString(),
  delayed: 2,
  failed: 0,
  failedEvents: 0,
  oldestWaitingAgeSeconds: 0,
  queueName,
  stalledEvents: 0,
  stalledJobIds: [],
  waiting: 0,
  ...overrides,
});
const busy = (queueName: string) => snapshot(queueName, { waiting: 101 });

/** One Redis, one alert channel and as many workers as a test asks for. */
function createWorld() {
  const redis = createMonitoringRedis();
  const alerts: QueueHealthNotification[] = [];
  const world = {
    alerts,
    createWorker: () => {
      const service = new QueueHealthMonitorService(
        {
          queueHealthAlertThrottleMs: HOUR,
          queueHealthMaxFailed: 25,
          queueHealthMaxOldestWaitingAgeSeconds: 900,
          queueHealthMaxWaiting: 100,
        } as never,
        createMockLogger(),
        {
          notify: async (alert: QueueHealthNotification) => {
            world.onNotify(alert);
            alerts.push(alert);
          },
        } as never,
      );
      return (...snapshots: OperationalQueueHealthSnapshot[]) =>
        service.processSnapshots(snapshots, redis.client);
    },
    onNotify: (_alert: QueueHealthNotification): void => {},
    redis,
    /** The alerts sent since the last call, as `kind queue`. */
    sent: () =>
      alerts
        .splice(0)
        .map(({ kind, snapshot: { queueName } }) => `${kind} ${queueName}`),
  };
  return Object.assign(world, { sweep: world.createWorker() });
}

describe('QueueHealthMonitorService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores the state of every queue and reads all incidents at once', async () => {
    const { redis, sent, sweep } = createWorld();
    const snapshots = CONSUMED_QUEUE_NAMES.map((name) => snapshot(name));

    await sweep(...snapshots, snapshot(WORKFLOW));

    expect(redis.scripts).toEqual([CONSUMED_QUEUE_NAMES.map(incidentKey)]);
    for (const stored of snapshots) {
      const key = snapshotKey(stored.queueName);
      expect(JSON.parse(String(redis.get(key)))).toEqual(stored);
      expect(redis.ttl(key)).toBe(15 * MINUTE);
      expect(redis.get(incidentKey(stored.queueName))).toEqual({
        status: 'healthy',
      });
    }
    expect(sent()).toEqual([]);
  });

  it('reports every limit a queue is over, and none it only reaches', async () => {
    const { alerts, sweep } = createWorld();

    await sweep(
      snapshot(WORKFLOW, {
        failedEvents: 26,
        oldestWaitingAgeSeconds: 901,
        waiting: 101,
      }),
      snapshot(DELIVERY, {
        // Failed jobs a queue still keeps are no new failures.
        failed: 100,
        failedEvents: 25,
        oldestWaitingAgeSeconds: 900,
        waiting: 100,
      }),
    );

    expect(alerts).toEqual([
      {
        breaches: [
          { actual: 101, kind: 'waiting', threshold: 100 },
          { actual: 901, kind: 'oldest-waiting-age-seconds', threshold: 900 },
          { actual: 26, kind: 'failed', threshold: 25 },
        ],
        incidentStartedAt: new Date(NOW).toISOString(),
        kind: 'breach',
        snapshot: expect.objectContaining({ queueName: WORKFLOW }),
      },
    ]);
  });

  it('follows one incident from its first alert to the next incident', async () => {
    const { alerts, redis, sent, sweep } = createWorld();
    const key = incidentKey(WORKFLOW);

    await sweep(busy(WORKFLOW));
    expect(sent()).toEqual([`breach ${WORKFLOW}`]);
    expect(redis.get(key)).toEqual({
      alerted: '1',
      breachStartedAt: String(NOW),
      lastAlertAt: String(NOW),
      status: 'breached',
    });
    expect(redis.ttl(key)).toBe(7 * 24 * HOUR);

    vi.setSystemTime(NOW + HOUR - 1);
    await sweep(busy(WORKFLOW));
    expect(sent()).toEqual([]);
    expect(redis.ttl(key)).toBe(7 * 24 * HOUR);

    vi.setSystemTime(NOW + HOUR);
    await sweep(busy(WORKFLOW));
    // It still names the moment the incident began.
    expect(alerts[0]?.incidentStartedAt).toBe(new Date(NOW).toISOString());
    expect(sent()).toEqual([`breach ${WORKFLOW}`]);

    vi.setSystemTime(NOW + HOUR + MINUTE);
    await sweep(snapshot(WORKFLOW, { failed: 100 }));
    expect(alerts).toEqual([
      expect.objectContaining({
        breaches: [],
        incidentStartedAt: new Date(NOW).toISOString(),
      }),
    ]);
    expect(sent()).toEqual([`recovery ${WORKFLOW}`]);
    expect(redis.get(key)).toEqual({ status: 'healthy' });

    await sweep(snapshot(WORKFLOW));
    expect(sent()).toEqual([]);

    vi.setSystemTime(NOW + HOUR + 2 * MINUTE);
    await sweep(busy(WORKFLOW));
    expect(sent()).toEqual([`breach ${WORKFLOW}`]);
  });

  it('keeps queues without a worker out of the alerts', async () => {
    const { redis, sent, sweep } = createWorld();

    await sweep(busy('default'), busy('youtube-processing'));

    for (const queue of ['default', 'youtube-processing']) {
      expect(redis.get(snapshotKey(queue))).toContain('"waiting":101');
      expect(redis.get(incidentKey(queue))).toBeUndefined();
    }
    expect(redis.scripts).toEqual([]);
    expect(sent()).toEqual([]);
  });

  it('sends one alert and one recovery from workers that sweep together', async () => {
    const { createWorker, sent, sweep } = createWorld();
    const other = createWorker();

    await Promise.all([sweep(busy(WORKFLOW)), other(busy(WORKFLOW))]);
    expect(sent()).toEqual([`breach ${WORKFLOW}`]);

    await Promise.all([sweep(snapshot(WORKFLOW)), other(snapshot(WORKFLOW))]);
    expect(sent()).toEqual([`recovery ${WORKFLOW}`]);
  });

  it('tries again on the next sweep when an alert or recovery could not be sent', async () => {
    const world = createWorld();
    const { redis, sent, sweep } = world;
    const breakOne = () => {
      world.onNotify = (alert) => {
        if (alert.snapshot.queueName === WORKFLOW)
          throw new Error('transport unavailable');
      };
    };

    breakOne();
    await sweep(busy(WORKFLOW), busy(DELIVERY));
    expect(sent()).toEqual([`breach ${DELIVERY}`]);
    world.onNotify = () => {};
    await sweep(busy(WORKFLOW), busy(DELIVERY));
    expect(sent()).toEqual([`breach ${WORKFLOW}`]);

    breakOne();
    await sweep(snapshot(WORKFLOW), snapshot(DELIVERY));
    expect(sent()).toEqual([`recovery ${DELIVERY}`]);
    expect(redis.get(incidentKey(WORKFLOW))).toMatchObject({
      status: 'breached',
    });
    world.onNotify = () => {};
    await sweep(snapshot(WORKFLOW), snapshot(DELIVERY));
    expect(sent()).toEqual([`recovery ${WORKFLOW}`]);
  });

  it('announces no recovery from an incident nobody was told about', async () => {
    const world = createWorld();
    const { redis, sent, sweep } = world;
    world.onNotify = () => {
      throw new Error('transport unavailable');
    };
    await sweep(busy(WORKFLOW));
    world.onNotify = () => {};

    await sweep(snapshot(WORKFLOW));

    expect(sent()).toEqual([]);
    expect(redis.get(incidentKey(WORKFLOW))).toEqual({ status: 'healthy' });
  });

  it('does not repeat a sent alert whose state could not be saved', async () => {
    const { redis, sent, sweep } = createWorld();
    redis.onCommand = (command, _key, field) => {
      if (command === 'hset' && field === 'alerted')
        throw new Error('state write unavailable');
    };

    await sweep(busy(WORKFLOW));
    await sweep(busy(WORKFLOW));

    expect(sent()).toEqual([`breach ${WORKFLOW}`]);
  });

  it('goes on with other queues when one snapshot cannot be stored', async () => {
    const { redis, sent, sweep } = createWorld();
    redis.onCommand = (_command, key) => {
      if (key === snapshotKey(WORKFLOW))
        throw new Error('snapshot unavailable');
    };

    await sweep(busy(WORKFLOW), busy(DELIVERY));

    expect(sent()).toEqual([`breach ${DELIVERY}`]);
  });

  describe('an incident that cannot be read', () => {
    /** Sweeps two busy queues on what the script answers. */
    async function sweepWith(answer: (keys: string[]) => unknown) {
      const { redis, sent, sweep } = createWorld();
      Object.assign(redis.client, {
        eval: async (_script: string, _count: number, ...keys: string[]) =>
          answer(keys),
      });
      await sweep(busy(WORKFLOW), busy(DELIVERY));
      // The snapshots are stored either way.
      for (const queue of [WORKFLOW, DELIVERY] satisfies QueueName[])
        expect(redis.get(snapshotKey(queue))).toContain('"waiting":101');
      return { redis, sent: sent() };
    }

    it.each([
      ['is no hash', false],
      ['has too few fields', [null, null]],
      ['has a number for a text', [1, null, null, 'breached']],
      ['has an unknown status', [null, null, null, 'unknown']],
      ['has no valid time', ['1', 'invalid', null, 'breached']],
      ['has a negative time', ['1', '-1', null, 'breached']],
    ])('is left alone when it %s', async (_, state) => {
      const { redis, sent } = await sweepWith((keys) =>
        keys.map((key) => [
          key,
          key === incidentKey(WORKFLOW) ? state : [null, null, null, null],
        ]),
      );

      expect(sent).toEqual([`breach ${DELIVERY}`]);
      expect(redis.get(incidentKey(WORKFLOW))).toBeUndefined();
    });

    it('is not mistaken for the incident of another queue', async () => {
      const { sent } = await sweepWith((keys) =>
        keys.map(() => [incidentKey(DELIVERY), [null, null, null, null]]),
      );

      expect(sent).toEqual([`breach ${DELIVERY}`]);
    });

    it.each([
      ['null', () => null],
      ['too few entries', () => []],
      ['a text', () => 'invalid'],
      [
        'too many entries',
        (keys: string[]) =>
          [...keys, 'extra'].map((key) => [key, [null, null, null, null]]),
      ],
      [
        'an error',
        () => {
          throw new Error('Redis unavailable');
        },
      ],
    ])('raises no alert when Redis answers %s', async (_, answer) => {
      const { redis, sent } = await sweepWith(answer);

      expect(sent).toEqual([]);
      expect(redis.get(incidentKey(WORKFLOW))).toBeUndefined();
    });
  });
});
