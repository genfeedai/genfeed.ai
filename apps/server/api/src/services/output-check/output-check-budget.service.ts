import { CacheService } from '@api/services/cache/cache.service';
import {
  OUTPUT_CHECK_DAILY_CAP_MICROS,
  OUTPUT_CHECK_ORGANIZATION_DAILY_CAP_MICROS,
} from '@api/services/output-check/output-check.constants';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Longer than the UTC day it counts, so a late settlement still finds it. */
const COUNTER_TTL_SECONDS = 2 * 24 * 60 * 60;

export interface OutputCheckReservation {
  keys: readonly string[];
  micros: number;
}

/**
 * What Genfeed may still spend today on checking and repairing output. The
 * highest possible cost is reserved before a paid call and corrected after it,
 * so parallel work cannot pass the cap. No customer credits are involved. When
 * the counter cannot be read, nothing is reserved and nothing is spent.
 */
@Traced()
@Injectable()
export class OutputCheckBudgetService {
  constructor(private readonly cache: CacheService) {}

  /** Null when today's money is used up, or when that cannot be known. */
  async reserve(
    organizationId: string,
    maximumMicros: number,
    now = new Date(),
  ): Promise<OutputCheckReservation | null> {
    const micros = Math.ceil(maximumMicros);
    if (!(micros > 0)) return null;
    const day = now.toISOString().slice(0, 10);
    const counters = [
      {
        cap: OUTPUT_CHECK_ORGANIZATION_DAILY_CAP_MICROS,
        key: `output-check:spend:${day}:org:${organizationId}`,
      },
      {
        cap: OUTPUT_CHECK_DAILY_CAP_MICROS,
        key: `output-check:spend:${day}`,
      },
    ];
    const taken: string[] = [];
    for (const { cap, key } of counters) {
      const total = await this.cache.incrWithExpire(
        key,
        COUNTER_TTL_SECONDS,
        micros,
      );
      // The counter reads 0 when the cache is unavailable: nothing was added.
      const isCounted = total > 0;
      if (isCounted) taken.push(key);
      if (!isCounted || total > cap) {
        await this.add(taken, -micros);
        return null;
      }
    }
    return { keys: taken, micros };
  }

  /** Replaces the reserved maximum with what was spent. */
  async settle(
    reservation: OutputCheckReservation,
    spentMicros: number,
  ): Promise<void> {
    await this.add(
      reservation.keys,
      Math.max(0, Math.ceil(spentMicros)) - reservation.micros,
    );
  }

  private async add(keys: readonly string[], micros: number): Promise<void> {
    if (micros === 0) return;
    for (const key of keys)
      await this.cache.incrWithExpire(key, COUNTER_TTL_SECONDS, micros);
  }
}
