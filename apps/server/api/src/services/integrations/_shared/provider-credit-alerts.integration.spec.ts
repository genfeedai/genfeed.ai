import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { connect, createServer } from 'node:net';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { CacheClientService } from '@api/services/cache/cache-client.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { RedisService } from '@libs/redis/redis.service';
import Redis from 'ioredis';
import { refusalKey } from './provider-balance.util';
import { ProviderCreditAlerts } from './provider-credit-alerts.service';

// The API shards provide a loopback Redis service, not a server executable.
const ciRedis =
  process.env.CI && process.env.REDIS_URL === 'redis://localhost:6379';
const hasRedisServer =
  spawnSync('redis-server', ['--version'], { stdio: 'ignore' }).status === 0;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForPort(port: number): Promise<void> {
  await vi.waitFor(
    () =>
      new Promise<void>((resolve, reject) => {
        const socket = connect({ host: '127.0.0.1', port });
        socket.once('connect', () => {
          socket.destroy();
          resolve();
        });
        socket.once('error', (error) => {
          socket.destroy();
          reject(error);
        });
      }),
    { interval: 50, timeout: 5_000 },
  );
}

describe.skipIf(!process.env.CI && !hasRedisServer)(
  'provider outage claims across workers',
  () => {
    const prefix = `credit-test:${randomUUID()}:`;
    let server: ChildProcess;
    let redis: Redis;
    beforeAll(async () => {
      if (ciRedis) {
        redis = new Redis({
          host: '127.0.0.1',
          port: 6379,
          keyPrefix: prefix,
          maxRetriesPerRequest: 1,
        });
        await redis.ping();
        return;
      }
      if (!hasRedisServer)
        throw new Error('Redis is required for provider credit tests');
      const port = await freePort();
      server = spawn(
        'redis-server',
        ['--port', String(port), '--bind', '127.0.0.1', '--save', ''],
        { stdio: 'ignore' },
      );
      await waitForPort(port);
      redis = new Redis({
        host: '127.0.0.1',
        keyPrefix: prefix,
        lazyConnect: true,
        maxRetriesPerRequest: 20,
        port,
        retryStrategy: (attempt) => (attempt > 40 ? null : 50),
      });
      await redis.connect();
    });

    afterAll(async () => {
      await redis?.quit();
      server?.kill();
    });

    afterEach(async () => {
      const keys = [
        'anthropic',
        'fal',
        'replicate',
        'openrouter',
        'crun',
        'twitter',
      ].flatMap((provider) => [
        refusalKey(provider),
        `${refusalKey(provider)}:alert`,
        `platform:provider:${provider}:low`,
      ]);
      await redis.del(...keys);
    });

    function setup() {
      const deliveries: Array<{
        channel: string;
        userId: string | null;
        organizationId: string | null;
        message?: { payload: { subject: string; html: string } };
      }> = [];
      const tx = {
        notificationEvent: {
          upsert: async ({
            create,
          }: {
            create: { deduplicationKey: string };
          }) => ({ id: create.deduplicationKey }),
        },
        notificationDelivery: {
          upsert: async ({
            create,
          }: {
            create: (typeof deliveries)[number];
          }) => {
            deliveries.push(create);
            return { id: String(deliveries.length), status: 'delivered' };
          },
        },
      };
      const operators = vi.fn().mockResolvedValue([
        {
          id: 'operator',
          email: 'operator@example.invalid',
          lastUsedOrganizationId: 'current',
          members: [{ organizationId: 'old' }, { organizationId: 'current' }],
        },
      ]);
      const prisma = asPrismaService({
        user: { findMany: operators },
        $transaction: (fn: (value: typeof tx) => Promise<unknown>) => fn(tx),
      });
      const recorder = {
        dispatchInTransaction:
          ActivityRecorderService.prototype.dispatchInTransaction,
        afterCommit: vi.fn(),
      } as unknown as ActivityRecorderService;
      const worker = () =>
        new ProviderCreditAlerts(
          { instance: redis, isReady: true } as unknown as CacheClientService,
          prisma,
          recorder,
          asConfigService({ get: () => 'https://app.example.invalid' }),
          createMockLogger(),
          { getPublisher: () => redis } as unknown as RedisService,
        );
      return { worker, deliveries, operators };
    }

    it('sends one bell and email per provider during a burst and clears active refusal evidence after success', async () => {
      const { worker, deliveries, operators } = setup();
      await Promise.all(
        Array.from({ length: 32 }, () => worker().refused('replicate')),
      );
      expect(operators).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { isDeleted: false, platformRole: 'SUPERADMIN' },
        }),
      );
      expect(deliveries).toMatchObject([
        {
          channel: 'email',
          organizationId: null,
          message: {
            payload: {
              subject: 'Replicate is out of credit',
              html: expect.stringContaining(
                'https://app.example.invalid/admin/economics/costs',
              ),
            },
          },
        },
        { channel: 'in_app', userId: 'operator', organizationId: 'current' },
      ]);
      expect(deliveries[0].message?.payload.html).toContain(
        'Generations on Replicate are failing',
      );
      const since = await redis.get(refusalKey('replicate'));
      await worker().reportLowBalance({
        provider: 'replicate',
        name: 'Replicate',
        status: 'out-of-credit',
        checkedAt: new Date().toISOString(),
        balance: null,
        unit: null,
        reason: '',
        estimatedSpendUsd: null,
        lastSuccessAt: null,
        lastRefusalAt: JSON.parse(since ?? 'null').latest,
      });
      await worker().refused('replicate');
      expect(
        JSON.parse((await redis.get(refusalKey('replicate'))) ?? 'null').since,
      ).toEqual(JSON.parse(since ?? 'null').since);
      await worker().refused('fal');
      await worker().recovered('replicate');
      expect(await redis.get(refusalKey('replicate'))).toBeNull();
      await worker().refused('replicate');
      await worker().refused('fal');
      expect(
        deliveries.map((row) => row.message?.payload.subject).filter(Boolean),
      ).toEqual(['Replicate is out of credit', 'fal.ai is out of credit']);
    });

    it('keeps one email and inbox item across alternating prices until six quiet hours', async () => {
      const { worker, deliveries } = setup();
      const now = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      const key = refusalKey('openrouter');
      try {
        for (let index = 0; index < 20; index++) {
          clock.mockReturnValue(now + index * 120000);
          await worker().refused('openrouter');
          await worker().recovered('openrouter');
          expect(await redis.get(key)).toBeNull();
        }
        expect(deliveries.map((item) => item.channel)).toEqual([
          'email',
          'in_app',
        ]);
        const state = `${key}:alert`;
        expect(await redis.pttl(state)).toBeGreaterThan(21590000);
        expect(await redis.pttl(state)).toBeLessThanOrEqual(21600000);
        // Accelerate Redis time independently of the mocked application clock.
        await redis.pexpire(state, 3000);
        await worker().recovered('openrouter');
        await worker().sweep();
        expect(await redis.pttl(state)).toBeLessThanOrEqual(3000);
        await redis.pexpire(state, 0);
        expect(await redis.exists(state)).toBe(0);
        clock.mockReturnValue(now + 7 * 3600000);
        await worker().refused('openrouter');
        expect(deliveries.map((item) => item.channel)).toEqual([
          'email',
          'in_app',
          'email',
          'in_app',
        ]);
      } finally {
        clock.mockRestore();
      }
    });

    it('starts a new refusal interval without resetting the reminder clock', async () => {
      const { worker, deliveries } = setup();
      const now = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      try {
        await worker().refused('crun');
        clock.mockReturnValue(now + 86000000);
        await worker().recovered('crun');
        clock.mockReturnValue(now + 86400000);
        await worker().sweep();
        expect(deliveries).toHaveLength(2);
        await worker().refused('crun');
        expect(deliveries[2].message?.payload.subject).toBe(
          'Crun is still out of credit',
        );
        expect(
          JSON.parse((await redis.get(refusalKey('crun'))) ?? 'null').since,
        ).toBe(new Date(now + 86400000).toISOString());
      } finally {
        clock.mockRestore();
      }
    });

    it('keeps the newer refusal and retries delivery when an older stream finishes', async () => {
      const { worker, deliveries, operators } = setup();
      const started = Date.now() - 1000;
      operators.mockRejectedValueOnce(new Error('offline'));
      await worker().refused('anthropic');
      await worker().recovered('anthropic', started);
      await worker().sweep();
      expect(deliveries.map((row) => row.channel)).toEqual(['email', 'in_app']);
      await worker().recovered('anthropic', Date.now() + 1);
      expect(await redis.get(refusalKey('anthropic'))).toBeNull();
    });

    it('preserves a legacy refusal timestamp after a rolling worker writes a string', async () => {
      const { worker } = setup();
      const key = refusalKey('replicate');
      await worker().refused('replicate');
      const since = new Date(Date.now() - 1000).toISOString();
      await redis.set(key, JSON.stringify(since));
      await worker().refused('replicate');
      expect(JSON.parse((await redis.get(key)) ?? 'null').since).toBe(since);
    });

    it('reminds once at 24 hours even if a job and the balance sweep race', async () => {
      const { worker, deliveries } = setup();
      const now = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      try {
        await worker().refused('fal');
        clock.mockReturnValue(now + 86_399_999);
        await worker().refused('fal');
        expect(deliveries).toHaveLength(2);
        clock.mockReturnValue(now + 86_400_000);
        await Promise.all([worker().sweep(), worker().refused('fal')]);
        clock.mockReturnValue(now + 3 * 86_400_000);
        await worker().sweep();
        expect(deliveries).toHaveLength(4);
        expect(deliveries[2].message?.payload.subject).toBe(
          'fal.ai is still out of credit',
        );
      } finally {
        clock.mockRestore();
      }
    });

    it('queues email even without a membership and a private bell even without an email', async () => {
      const { worker, deliveries, operators } = setup();
      operators.mockResolvedValue([
        { id: 'email-only', email: 'operator@example.invalid', members: [] },
        {
          id: 'inbox-only',
          email: null,
          lastUsedOrganizationId: 'revoked',
          members: [{ organizationId: 'valid' }],
        },
      ]);
      await worker().refused('crun');
      expect(deliveries).toMatchObject([
        { channel: 'email', organizationId: null },
        { channel: 'in_app', organizationId: 'valid', userId: 'inbox-only' },
      ]);
    });

    it('preserves refusal evidence after a failed dispatch and retries it on the sweep', async () => {
      const { worker, deliveries, operators } = setup();
      operators.mockRejectedValueOnce(new Error('database unavailable'));
      await expect(worker().refused('twitter')).resolves.toBeUndefined();
      expect(await redis.get(refusalKey('twitter'))).toBeTruthy();
      await worker().sweep();
      expect(deliveries).toHaveLength(2);
      expect(deliveries[0].message?.payload.subject).toBe('X is out of credit');
    });
  },
);
