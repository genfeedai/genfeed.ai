import { CronCreditsService } from '@workers/crons/credits/cron.credits.service';
import {
  LIFETIME_DEAL_CREDIT_GRANT_LOCK_KEY,
  LIFETIME_DEAL_CREDIT_GRANT_LOCK_TTL_SECONDS,
} from '@workers/crons/credits/lifetime-deal-credit-grant.constants';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-10-10T12:00:00.000Z');

/**
 * A lock store with owners and TTLs, plus referral settlements and
 * lifetime-deal sweeps recorded.
 */
function buildService() {
  const locks = new Map<string, { owner: string; ttlSeconds: number }>();
  const referralSettlements: Date[] = [];
  const lifetimeSweeps: { asOf: Date; size: number }[] = [];

  const cache = {
    acquireLock: async (key: string, ttlSeconds: number) => {
      if (locks.has(key)) return false;
      locks.set(key, { owner: 'this-worker', ttlSeconds });
      return true;
    },
    releaseLock: async (key: string) => locks.delete(key),
  };
  const service = new CronCreditsService(
    {
      settleDueRewards: async () => {
        referralSettlements.push(new Date());
      },
    } as unknown as ConstructorParameters<typeof CronCreditsService>[0],
    cache as unknown as ConstructorParameters<typeof CronCreditsService>[1],
    {
      debug: () => undefined,
      error: () => undefined,
      log: () => undefined,
    } as unknown as ConstructorParameters<typeof CronCreditsService>[2],
    {} as ConstructorParameters<typeof CronCreditsService>[3],
    {
      grantAllDueCredits: async (asOf: Date, size: number) => {
        lifetimeSweeps.push({ asOf, size });
        return { failed: 0, grants: 2, seats: 3 };
      },
    } as unknown as ConstructorParameters<typeof CronCreditsService>[4],
  );
  return { lifetimeSweeps, locks, referralSettlements, service };
}

describe('CronCreditsService', () => {
  it('settles referral rewards once per call', async () => {
    const { referralSettlements, service } = buildService();

    await service.settleReferralRewards();

    expect(referralSettlements).toHaveLength(1);
  });

  it('grants due lifetime-deal credits as of the tick and releases the lock', async () => {
    const { lifetimeSweeps, locks, service } = buildService();

    await expect(service.grantLifetimeDealCredits(NOW)).resolves.toEqual({
      failed: 0,
      grants: 2,
      seats: 3,
    });

    expect(lifetimeSweeps).toEqual([{ asOf: NOW, size: 100 }]);
    expect(locks.size).toBe(0);
  });

  it('skips the lifetime-deal sweep while another worker holds it', async () => {
    const { lifetimeSweeps, locks, service } = buildService();
    locks.set(LIFETIME_DEAL_CREDIT_GRANT_LOCK_KEY, {
      owner: 'other-worker',
      ttlSeconds: LIFETIME_DEAL_CREDIT_GRANT_LOCK_TTL_SECONDS,
    });

    await expect(service.grantLifetimeDealCredits(NOW)).resolves.toBeNull();

    expect(lifetimeSweeps).toEqual([]);
  });
});
