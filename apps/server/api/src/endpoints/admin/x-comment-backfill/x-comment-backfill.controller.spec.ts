import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { AdminXCommentBackfillController } from '@api/endpoints/admin/x-comment-backfill/x-comment-backfill.controller';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';

function setup() {
  const backfillNativeXComments = vi.fn(async () => ({}));
  return {
    backfillNativeXComments,
    controller: new AdminXCommentBackfillController({
      backfillNativeXComments,
    } as never),
  };
}

describe('X comment backfill operator boundary', () => {
  it('requires the IP allow-list and a platform super admin', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AdminXCommentBackfillController),
    ).toEqual([IpWhitelistGuard, SuperAdminGuard, RolesGuard]);
  });

  it.each([undefined, {}, { isDryRun: true }])(
    'only estimates for %o',
    async (body) => {
      const { backfillNativeXComments, controller } = setup();
      await controller.run('org', 'account', body);
      expect(backfillNativeXComments).toHaveBeenCalledWith('org', 'account', {
        isDryRun: true,
        maxUsd: 0,
      });
    },
  );

  it.each([
    { isDryRun: false },
    { isDryRun: false, maxUsd: 0 },
    { isDryRun: false, maxUsd: 51 },
    { maxUsd: 5 },
    { isDryRun: 'false', maxUsd: 5 },
    { isDryRun: true, maxUsd: 5 },
  ])('spends nothing for %o', async (body) => {
    const { backfillNativeXComments, controller } = setup();
    await expect(controller.run('org', 'account', body)).rejects.toThrow(
      'maxUsd',
    );
    expect(backfillNativeXComments).not.toHaveBeenCalled();
  });
});
