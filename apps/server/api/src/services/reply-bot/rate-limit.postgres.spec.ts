/**
 * A bot's reply limit and a person's cooldown hold when many comments are
 * handled at once by separate processes, on PostgreSQL (#15258).
 */

import { randomUUID } from 'node:crypto';
import { RateLimitService } from '@api/services/reply-bot/rate-limit.service';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PrismaService } from '@libs/prisma/prisma.service';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh ids and rows are not cleaned up.
const connectionString = process.env.BRAND_DELETE_SAFETY_TEST_DATABASE_URL;

const HOUR_MS = 60 * 60 * 1000;

describe.skipIf(!connectionString)('reply bot limits on PostgreSQL', () => {
  const env: Record<string, string | undefined> = {
    DATABASE_URL: connectionString,
  };
  const connect = () =>
    new PrismaService(
      asConfigService({
        get: (key: string) => env[key],
        mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
      }),
    );
  // Two connection pools stand in for two processes.
  const pools = connectionString ? [connect(), connect()] : [];
  const bare = connectionString
    ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
    : null;
  const errors: unknown[] = [];
  const logger = createMockLogger({
    error: vi.fn((_message: string, error?: unknown) => {
      errors.push(error);
    }),
  });
  const processes = pools.map((prisma) => new RateLimitService(logger, prisma));

  const suffix = randomUUID().slice(0, 8);
  const organizationId = `org-${suffix}`;
  const userId = `user-${suffix}`;

  const createBot = async (rateLimits: Record<string, number>) => {
    const bot = await (bare as PrismaClient).replyBotConfig.create({
      data: { config: { rateLimits }, organizationId, userId },
    });
    return bot.id;
  };
  const atOnce = <T>(
    count: number,
    run: (process: RateLimitService) => Promise<T>,
  ) =>
    Promise.all(
      Array.from({ length: count }, (_, index) =>
        run(processes[index % processes.length] as RateLimitService),
      ),
    );

  beforeAll(async () => {
    const raw = bare as PrismaClient;
    await raw.user.create({ data: { handle: userId, id: userId } });
    await raw.organization.create({
      data: {
        id: organizationId,
        label: 'Reply limits',
        slug: organizationId,
        userId,
      },
    });
  });

  afterAll(async () => {
    await Promise.all(pools.map((prisma) => prisma.$disconnect()));
    await bare?.$disconnect();
  });

  it('gives out exactly the hourly limit to comments handled at once', async () => {
    const botId = await createBot({
      maxRepliesPerDay: 50,
      maxRepliesPerHour: 3,
    });
    const startedAt = Date.now();

    const results = await atOnce(8, (process) =>
      process.reserveCapacity(botId, organizationId),
    );

    expect(errors).toEqual([]);
    expect(results.filter((result) => result.allowed)).toHaveLength(3);
    for (const held of results.filter((result) => !result.allowed)) {
      expect(held.reason).toBe('Hourly rate limit exceeded');
      expect(held.retryAt?.getTime()).toBeGreaterThanOrEqual(
        startedAt + HOUR_MS,
      );
    }
  });

  it('gives a slot that was handed back to one other comment', async () => {
    const botId = await createBot({
      maxRepliesPerDay: 50,
      maxRepliesPerHour: 1,
    });
    const [first, second] = processes as [RateLimitService, RateLimitService];
    const taken = await first.reserveCapacity(botId, organizationId);
    await second.releaseCapacity(organizationId, taken.reservationId);

    const results = await atOnce(4, (process) =>
      process.reserveCapacity(botId, organizationId),
    );

    expect(errors).toEqual([]);
    expect(results.filter((result) => result.allowed)).toHaveLength(1);
  });

  it('gives one of several comments by a person their cooldown', async () => {
    const botId = await createBot({ cooldownMinutes: 60 });

    const results = await atOnce(6, (process) =>
      process.reserveCooldown(botId, organizationId, { id: 'person-1' }),
    );

    expect(errors).toEqual([]);
    expect(results.filter((result) => result.allowed)).toHaveLength(1);
  });
});
