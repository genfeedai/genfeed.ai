import { AdminBrokenVideosController } from '@api/endpoints/admin/broken-videos/broken-videos.controller';
import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';

const result = {
  dryRun: true,
  failed: 0,
  missingFile: 0,
  purged: 0,
  videos: [],
};

function create() {
  const purgeService = {
    purge: vi.fn(async () => {
      // The purge reads inside the path organization's tenant context.
      expect(getTenantContext()?.organizationId).toBe('org-1');
      return result;
    }),
  };
  return {
    controller: new AdminBrokenVideosController(purgeService as never),
    purgeService,
  };
}

describe('AdminBrokenVideosController', () => {
  it('uses the admin access gate', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AdminBrokenVideosController),
    ).toEqual([AdminAccessGuard]);
  });

  it('defaults to a dry run', async () => {
    const { controller, purgeService } = create();

    await controller.purge('org-1', {});

    expect(purgeService.purge).toHaveBeenCalledWith('org-1', {
      dryRun: true,
      failedOlderThanHours: 24,
      limit: 100,
    });
  });

  it('passes an explicit purge through', async () => {
    const { controller, purgeService } = create();

    await controller.purge('org-1', {
      dryRun: false,
      failedOlderThanHours: 48,
      limit: 250,
    });

    expect(purgeService.purge).toHaveBeenCalledWith('org-1', {
      dryRun: false,
      failedOlderThanHours: 48,
      limit: 250,
    });
  });

  it.each([{ limit: 501 }, { limit: 0 }, { dryRun: 'no' }, { unknown: true }])(
    'rejects a malformed body %o',
    async (body) => {
      const { controller, purgeService } = create();

      await expect(controller.purge('org-1', body)).rejects.toThrow(
        BadRequestException,
      );
      expect(purgeService.purge).not.toHaveBeenCalled();
    },
  );
});
