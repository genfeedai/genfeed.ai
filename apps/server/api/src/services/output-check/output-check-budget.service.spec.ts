import {
  OUTPUT_CHECK_DAILY_CAP_MICROS,
  OUTPUT_CHECK_ORGANIZATION_DAILY_CAP_MICROS,
} from '@api/services/output-check/output-check.constants';
import { OutputCheckBudgetService } from '@api/services/output-check/output-check-budget.service';
import { describe, expect, it } from 'vitest';

const DAY = new Date('2026-12-28T10:00:00.000Z');
const NEXT_DAY = new Date('2026-12-29T00:00:00.000Z');

function setup(isAvailable = true) {
  const counters = new Map<string, number>();
  const service = new OutputCheckBudgetService({
    incrWithExpire: async (key: string, _ttl: number, by: number) => {
      if (!isAvailable) return 0;
      const total = (counters.get(key) ?? 0) + by;
      counters.set(key, total);
      return total;
    },
  } as never);
  return { counters, service };
}

const ORG_CAP = OUTPUT_CHECK_ORGANIZATION_DAILY_CAP_MICROS;

describe('OutputCheckBudgetService', () => {
  it('stops one organization at its own cap and starts again the next day', async () => {
    const { service } = setup();
    expect(await service.reserve('org-1', ORG_CAP, DAY)).not.toBeNull();
    expect(await service.reserve('org-1', 1, DAY)).toBeNull();
    expect(await service.reserve('org-2', 1, DAY)).not.toBeNull();
    expect(await service.reserve('org-1', 1, NEXT_DAY)).not.toBeNull();
  });

  it('never reserves past the cap for all organizations, however many ask at once', async () => {
    const { service } = setup();
    const asked = Math.floor(OUTPUT_CHECK_DAILY_CAP_MICROS / ORG_CAP) + 5;
    const reservations = await Promise.all(
      Array.from({ length: asked }, (_, index) =>
        service.reserve(`org-${index}`, ORG_CAP, DAY),
      ),
    );
    const reserved = reservations.reduce(
      (total, item) => total + (item?.micros ?? 0),
      0,
    );
    expect(reserved).toBeGreaterThan(0);
    expect(reserved).toBeLessThanOrEqual(OUTPUT_CHECK_DAILY_CAP_MICROS);
  });

  it('gives back what a refused reservation had counted', async () => {
    const { counters, service } = setup();
    expect(await service.reserve('org-1', ORG_CAP + 1, DAY)).toBeNull();
    expect([...counters.values()].every((total) => total === 0)).toBe(true);
  });

  it('settles to what was spent, so the rest can be used again', async () => {
    const { service } = setup();
    const reservation = await service.reserve('org-1', ORG_CAP, DAY);
    if (!reservation) throw new Error('expected a reservation');
    await service.settle(reservation, ORG_CAP - 100);
    expect(await service.reserve('org-1', 101, DAY)).toBeNull();
    expect(await service.reserve('org-1', 100, DAY)).not.toBeNull();
  });

  it('spends nothing when the counter is unavailable', async () => {
    const { service } = setup(false);
    expect(await service.reserve('org-1', 1, DAY)).toBeNull();
  });
});
