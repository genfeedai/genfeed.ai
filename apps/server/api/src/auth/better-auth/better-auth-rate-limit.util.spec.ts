/**
 * What operators are told while the store fails open (#738 criterion 7). That
 * it fails open is covered against the real Better Auth handler in
 * `better-auth-rate-limit.integration.spec.ts`. Nobody notices that from the
 * outside: sign-in keeps answering while shared limits are off, so the signal
 * matters, and it may never turn a Redis outage into a sign-in outage.
 */
import type {
  IBetterAuthRateLimitDegradedEvent,
  IBetterAuthRateLimitRecoveredEvent,
  IBetterAuthRateLimitRedisCommands,
  IBuildRedisRateLimitStoreOptions,
} from './better-auth.types';
import { createFakeRateLimitRedis } from './better-auth-rate-limit.testing';
import { buildRedisRateLimitStore } from './better-auth-rate-limit.util';

const INTERVAL_MS = 60_000;
const REARM_FLOOR_MS = 5_000;
const ALLOWED = { allowed: true, retryAfter: null };
const DOWN = {
  operation: 'consume',
  reason: 'client-unavailable',
  suppressedCount: 0,
};

/** A store on a Redis that can go down, and everything operators were told. */
function createWorld(options: IBuildRedisRateLimitStoreOptions = {}) {
  const redis: { commands: IBetterAuthRateLimitRedisCommands; isUp: boolean } =
    { commands: createFakeRateLimitRedis(), isUp: true };
  const signals: Array<
    | IBetterAuthRateLimitDegradedEvent
    | { recovered: IBetterAuthRateLimitRecoveredEvent }
  > = [];
  const store = buildRedisRateLimitStore(
    {
      get instance() {
        if (!redis.isUp) throw new Error('Used while it was down');
        return redis.commands;
      },
      get isReady() {
        return redis.isUp;
      },
    },
    {
      degradationSignalIntervalMs: INTERVAL_MS,
      onDegraded: (event) => signals.push(event),
      onRecovered: (event) => signals.push({ recovered: event }),
      recoveryRearmFloorMs: REARM_FLOOR_MS,
      ...options,
    },
  );
  const attempt = () =>
    store.consume('ba:ratelimit:203.0.113.10|/sign-in/email', {
      identity: 'ip',
      max: 3,
      now: 1_000,
      ttlSeconds: 60,
      windowMs: 10_000,
    });
  return {
    attempt,
    /** Attempts to sign in while Redis is up or down. */
    attemptWhile: (isUp: boolean) => {
      redis.isUp = isUp;
      return attempt();
    },
    redis,
    signals,
  };
}

describe('buildRedisRateLimitStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts attempts and says nothing while Redis is up', async () => {
    const world = createWorld();

    for (let count = 0; count < 3; count += 1)
      await expect(world.attempt()).resolves.toEqual(ALLOWED);
    await expect(world.attempt()).resolves.toEqual({
      allowed: false,
      retryAfter: 10,
    });

    expect(world.signals).toEqual([]);
  });

  it('lets the attempt through and reports it when Redis is down', async () => {
    const world = createWorld();

    await expect(world.attemptWhile(false)).resolves.toBeNull();

    // There is no error to report here, so the event has no such field.
    expect(world.signals).toStrictEqual([DOWN]);
  });

  it('lets the attempt through and reports it when a command fails', async () => {
    const world = createWorld();
    const error = new Error('ECONNREFUSED');
    world.redis.commands = {
      eval: async () => {
        throw error;
      },
    };

    await expect(world.attempt()).resolves.toBeNull();

    expect(world.signals).toEqual([
      { ...DOWN, error, reason: 'command-failed' },
    ]);
  });

  it.each([['OK'], [['1', 0]], [[1, null]]])(
    'treats the answer %j as a failed command',
    async (answer) => {
      const world = createWorld();
      world.redis.commands = { eval: async () => answer };

      await expect(world.attempt()).resolves.toBeNull();

      expect(world.signals).toMatchObject([
        {
          error: { message: 'Unexpected rate-limit script reply' },
          reason: 'command-failed',
        },
      ]);
    },
  );

  it('reports a long outage once a minute, with how many it left out', async () => {
    const world = createWorld();

    for (let count = 0; count < 11; count += 1) await world.attemptWhile(false);
    vi.advanceTimersByTime(INTERVAL_MS - 1);
    await world.attempt();
    expect(world.signals).toEqual([DOWN]);

    vi.advanceTimersByTime(1);
    await world.attempt();
    expect(world.signals).toEqual([DOWN, { ...DOWN, suppressedCount: 11 }]);
  });

  it('reports a recovery once, with the size of the outage', async () => {
    const world = createWorld();

    await world.attemptWhile(false);
    await world.attempt();
    await world.attemptWhile(true);
    await world.attempt();

    expect(world.signals).toEqual([
      DOWN,
      { recovered: { degradedCount: 2, operation: 'consume' } },
    ]);
  });

  it('reports the next outage soon after a recovery, but not at once', async () => {
    const world = createWorld();
    await world.attemptWhile(false);
    await world.attemptWhile(true);
    world.signals.length = 0;

    vi.advanceTimersByTime(REARM_FLOOR_MS - 1);
    await world.attemptWhile(false);
    expect(world.signals).toEqual([]);

    vi.advanceTimersByTime(1);
    await world.attempt();
    expect(world.signals).toEqual([{ ...DOWN, suppressedCount: 1 }]);
  });

  it('is not flooded by a connection that comes and goes', async () => {
    const world = createWorld();

    for (let count = 0; count < 20; count += 1) {
      await world.attemptWhile(false);
      await world.attemptWhile(true);
    }

    // A recovery is only news when the outage was.
    expect(world.signals).toEqual([
      DOWN,
      { recovered: { degradedCount: 1, operation: 'consume' } },
    ]);
  });

  it('never waits longer after a recovery than during an outage', async () => {
    const world = createWorld({ recoveryRearmFloorMs: INTERVAL_MS * 10 });
    await world.attemptWhile(false);
    await world.attemptWhile(true);
    world.signals.length = 0;

    vi.advanceTimersByTime(INTERVAL_MS);
    await world.attemptWhile(false);

    expect(world.signals).toEqual([DOWN]);
  });

  it('keeps working when reporting fails', async () => {
    const calls: string[] = [];
    const fail = (name: string) => () => {
      calls.push(name);
      throw new Error('No log');
    };
    const world = createWorld({
      onDegraded: fail('down'),
      onRecovered: fail('up'),
    });

    await expect(world.attemptWhile(false)).resolves.toBeNull();
    await expect(world.attemptWhile(true)).resolves.toEqual(ALLOWED);

    expect(calls).toEqual(['down', 'up']);
  });

  it('needs nobody to report to', async () => {
    const world = createWorld({
      onDegraded: undefined,
      onRecovered: undefined,
    });

    await expect(world.attemptWhile(false)).resolves.toBeNull();
    await expect(world.attemptWhile(true)).resolves.toEqual(ALLOWED);
  });
});
