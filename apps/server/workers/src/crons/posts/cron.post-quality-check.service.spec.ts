import { CronPostQualityCheckService } from '@workers/crons/posts/cron.post-quality-check.service';
import { afterEach, describe, expect, it, vi } from 'vitest';

function build(isFree = true) {
  const lease = {
    extend: vi.fn().mockResolvedValue(true),
    release: vi.fn().mockResolvedValue(undefined),
  };
  const checkDuePosts = vi.fn().mockResolvedValue(0);
  const logger = { error: vi.fn() };
  const service = new CronPostQualityCheckService(
    { checkDuePosts } as never,
    { acquire: vi.fn().mockResolvedValue(isFree ? lease : null) } as never,
    logger as never,
  );
  return { checkDuePosts, lease, logger, service };
}

describe('CronPostQualityCheckService', () => {
  afterEach(() => vi.useRealTimers());

  it('does nothing while another run is still busy', async () => {
    const { checkDuePosts, service } = build(false);
    await service.checkDuePosts();
    expect(checkDuePosts).not.toHaveBeenCalled();
  });

  it('keeps its lock through a slow run, then gives it back', async () => {
    vi.useFakeTimers();
    const { checkDuePosts, lease, service } = build();
    let finish = () => {};
    checkDuePosts.mockReturnValue(
      new Promise<number>((resolve) => {
        finish = () => resolve(1);
      }),
    );
    const run = service.checkDuePosts();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(lease.extend.mock.calls.length).toBeGreaterThanOrEqual(5);
    expect(lease.release).not.toHaveBeenCalled();
    finish();
    await run;
    expect(lease.release).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives the lock back when a run fails', async () => {
    const { checkDuePosts, lease, logger, service } = build();
    checkDuePosts.mockRejectedValue(new Error('no database'));
    await service.checkDuePosts();
    expect(logger.error).toHaveBeenCalled();
    expect(lease.release).toHaveBeenCalledTimes(1);
  });
});
