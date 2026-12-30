import { RateLimitService } from '@api/services/reply-bot/rate-limit.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const START = new Date('2026-12-01T09:00:00.000Z');

interface Slot {
  organizationId: string;
  processedAt: Date;
  processedBy: string;
  replyBotConfigId: string;
  tweetId: string;
}

/** The slots table, shared by every process of a test. */
function setup(rateLimits: Record<string, number>, isActive = true) {
  const slots: Slot[] = [];
  const isOf = (
    slot: Slot,
    {
      processedAt,
      ...where
    }: Partial<Omit<Slot, 'processedAt'>> & {
      processedAt?: { lte: Date };
    },
  ) =>
    Object.entries(where).every(
      ([key, value]) => slot[key as keyof Slot] === value,
    ) &&
    (!processedAt || slot.processedAt <= processedAt.lte);
  const processedTweet = {
    create: async ({ data }: { data: Slot }) => {
      slots.push(data);
      return data;
    },
    deleteMany: async ({ where }: { where: Parameters<typeof isOf>[1] }) => {
      const gone = slots.filter((slot) => isOf(slot, where));
      for (const slot of gone) slots.splice(slots.indexOf(slot), 1);
      return { count: gone.length };
    },
    findMany: async ({
      take,
      where,
    }: {
      take: number;
      where: Parameters<typeof isOf>[1];
    }) =>
      slots
        .filter((slot) => isOf(slot, where))
        .sort((a, b) => Number(b.processedAt) - Number(a.processedAt))
        .slice(0, take),
  };
  // The advisory lock: one reservation at a time.
  let lock: Promise<unknown> = Promise.resolve();
  const prisma = asPrismaService({
    $transaction: (work: (tx: unknown) => Promise<unknown>) => {
      const run = lock.then(() =>
        work({ $queryRaw: async () => [], processedTweet }),
      );
      lock = run.catch(() => undefined);
      return run;
    },
    processedTweet,
    replyBotConfig: {
      findFirst: async () => ({ config: { rateLimits }, isActive }),
    },
  });
  const createProcess = () => new RateLimitService(createMockLogger(), prisma);
  return { createProcess, slots };
}

describe('RateLimitService.reserveCapacity', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets only one of two processes take the last slot', async () => {
    const { createProcess } = setup({ maxRepliesPerHour: 1 });

    const verdicts = await Promise.all([
      createProcess().reserveCapacity('bot-1', 'org-1'),
      createProcess().reserveCapacity('bot-1', 'org-1'),
    ]);

    expect(verdicts.map((verdict) => verdict.allowed).sort()).toEqual([
      false,
      true,
    ]);
  });

  it('gives a released slot back', async () => {
    const service = setup({ maxRepliesPerHour: 1 }).createProcess();

    const { reservationId } = await service.reserveCapacity('bot-1', 'org-1');
    await service.releaseCapacity('org-2', reservationId);
    await expect(
      service.reserveCapacity('bot-1', 'org-1'),
    ).resolves.toMatchObject({ allowed: false });

    await service.releaseCapacity('org-1', reservationId);
    await expect(
      service.reserveCapacity('bot-1', 'org-1'),
    ).resolves.toMatchObject({ allowed: true });
  });

  it('says when the hourly limit has room again', async () => {
    const service = setup({ maxRepliesPerHour: 2 }).createProcess();
    await service.reserveCapacity('bot-1', 'org-1');
    vi.setSystemTime(START.getTime() + 10 * MINUTE);
    await service.reserveCapacity('bot-1', 'org-1');

    await expect(service.reserveCapacity('bot-1', 'org-1')).resolves.toEqual({
      allowed: false,
      reason: 'Hourly rate limit exceeded',
      retryAt: new Date(START.getTime() + HOUR),
    });

    vi.setSystemTime(START.getTime() + HOUR);
    await expect(
      service.reserveCapacity('bot-1', 'org-1'),
    ).resolves.toMatchObject({ allowed: true });
  });

  it('says when the daily limit has room again and drops slots after a day', async () => {
    const { createProcess, slots } = setup({
      maxRepliesPerDay: 1,
      maxRepliesPerHour: 5,
    });
    const service = createProcess();
    await service.reserveCapacity('bot-1', 'org-1');

    await expect(service.reserveCapacity('bot-1', 'org-1')).resolves.toEqual({
      allowed: false,
      reason: 'Daily rate limit exceeded',
      retryAt: new Date(START.getTime() + 24 * HOUR),
    });

    vi.setSystemTime(START.getTime() + 24 * HOUR);
    await service.reserveCapacity('bot-1', 'org-1');
    expect(slots).toHaveLength(1);
  });

  it('counts each bot on its own', async () => {
    const service = setup({ maxRepliesPerHour: 1 }).createProcess();
    await service.reserveCapacity('bot-1', 'org-1');

    await expect(
      service.reserveCapacity('bot-2', 'org-1'),
    ).resolves.toMatchObject({ allowed: true });
  });

  it('gives a paused bot no time to ask again', async () => {
    const service = setup({}, false).createProcess();

    await expect(service.reserveCapacity('bot-1', 'org-1')).resolves.toEqual({
      allowed: false,
      reason: 'Bot is paused',
    });
  });
});
