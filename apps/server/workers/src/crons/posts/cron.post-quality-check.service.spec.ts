import { CronPostQualityCheckService } from '@workers/crons/posts/cron.post-quality-check.service';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** A lock that frees itself after two minutes unless it is renewed. */
const LOCK_TTL_MS = 120_000;

function build(work: () => Promise<number>) {
  const state = { errors: 0, lockedUntil: 0, runs: 0 };
  const renew = async () => {
    state.lockedUntil = Date.now() + LOCK_TTL_MS;
    return true;
  };
  const service = new CronPostQualityCheckService(
    {
      checkDuePosts: async () => {
        state.runs++;
        return await work();
      },
    } as never,
    {
      acquire: async () => {
        if (state.lockedUntil > Date.now()) return null;
        await renew();
        return {
          extend: renew,
          release: async () => {
            state.lockedUntil = 0;
          },
        };
      },
    } as never,
    { error: () => state.errors++ } as never,
  );
  return { service, state };
}

describe('CronPostQualityCheckService', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps later runs out for as long as a slow run takes, then lets them in', async () => {
    vi.useFakeTimers();
    let finish = () => {};
    const { service, state } = build(
      () =>
        new Promise<number>((resolve) => {
          finish = () => resolve(1);
        }),
    );
    const slow = service.checkDuePosts();
    for (let minute = 0; minute < 6; minute++) {
      await vi.advanceTimersByTimeAsync(60_000);
      await service.checkDuePosts();
    }
    expect(state.runs).toBe(1);

    finish();
    await slow;
    expect(vi.getTimerCount()).toBe(0);
    const next = service.checkDuePosts();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.runs).toBe(2);
    finish();
    await next;
  });

  it('logs a failed run and lets the next one in', async () => {
    const { service, state } = build(async () => {
      throw new Error('no database');
    });
    await service.checkDuePosts();
    await service.checkDuePosts();
    expect(state).toMatchObject({ errors: 2, lockedUntil: 0, runs: 2 });
  });
});
