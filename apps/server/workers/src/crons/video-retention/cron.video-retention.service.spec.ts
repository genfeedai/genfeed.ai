import { CronVideoRetentionService } from '@workers/crons/video-retention/cron.video-retention.service';
import { describe, expect, it, vi } from 'vitest';

describe('CronVideoRetentionService', () => {
  it('sweeps expired videos, then purges the trash, and reports both', async () => {
    const order: string[] = [];
    const retention = {
      sweep: vi.fn(async () => {
        order.push('videos');
        return {
          deleted: 2,
          failed: 0,
          organizations: 1,
          skippedOrganizations: 0,
        };
      }),
    };
    const trashPurge = {
      sweep: vi.fn(async () => {
        order.push('trash');
        return { failed: 1, purged: 3 };
      }),
    };
    const now = new Date('2026-12-09T12:10:00.000Z');

    const result = await new CronVideoRetentionService(
      retention as never,
      trashPurge as never,
    ).expireUnpostedVideos(now);

    expect(order).toEqual(['videos', 'trash']);
    expect(retention.sweep).toHaveBeenCalledWith(now);
    expect(trashPurge.sweep).toHaveBeenCalledWith(now);
    expect(result).toEqual({
      deleted: 2,
      failed: 0,
      organizations: 1,
      skippedOrganizations: 0,
      trash: { failed: 1, purged: 3 },
    });
  });
});
