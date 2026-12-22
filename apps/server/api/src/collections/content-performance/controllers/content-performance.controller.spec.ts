import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { ContentPerformanceController } from '@api/collections/content-performance/controllers/content-performance.controller';
import { YOUTUBE_APP_ONLY_MESSAGE } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('ContentPerformanceController and YouTube', () => {
  const performance = {
    findOne: vi.fn(),
    findOneSelect: vi.fn(),
    patch: vi.fn(),
  };
  const user = { id: 'user-1', organizationId: 'org-1' };
  const request = { headers: {}, originalUrl: '/content-performance/record-1' };
  const controller = new ContentPerformanceController(
    performance as never,
    {} as never,
    { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
  );
  const store = (platform: string) => {
    const record = {
      id: 'record-1',
      organizationId: 'org-1',
      platform,
      views: 42,
    };
    performance.findOne.mockResolvedValue(record);
    performance.findOneSelect.mockResolvedValue(record);
    performance.patch.mockResolvedValue({ ...record, isDeleted: true });
  };
  const read = () =>
    controller.findOne(request as never, 'record-1', user as never);
  const remove = () => controller.delete('record-1', user as never);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  for (const platform of ['YOUTUBE', 'youtube']) {
    it.each(OUTSIDE_CALLERS)(
      `refuses a stored ${platform} record to %s`,
      async (_caller, origin) => {
        store(platform);
        await expect(runWithActionOrigin(origin, read)).rejects.toThrow(
          YOUTUBE_APP_ONLY_MESSAGE,
        );
        await expect(runWithActionOrigin(origin, remove)).rejects.toThrow(
          YOUTUBE_APP_ONLY_MESSAGE,
        );
        expect(performance.patch).not.toHaveBeenCalled();
      },
    );
  }

  it('serves the records of the other channels to an outside caller', async () => {
    store('TIKTOK');
    await expect(
      runWithActionOrigin(OUTSIDE_CALLERS[0][1], read),
    ).resolves.toMatchObject({
      data: { id: 'record-1' },
    });
  });

  it.each(IN_APP_CALLERS)(
    'serves and deletes a YouTube record for %s',
    async (_caller, origin) => {
      store('YOUTUBE');
      await expect(runWithActionOrigin(origin, read)).resolves.toMatchObject({
        data: { id: 'record-1' },
      });
      await runWithActionOrigin(origin, remove);
      expect(performance.patch).toHaveBeenCalled();
    },
  );
});
