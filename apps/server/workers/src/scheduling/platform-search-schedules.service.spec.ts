import { expect, it, vi } from 'vitest';
import { PlatformSearchSchedulesService } from './platform-search-schedules.service';

it('keeps refreshing other brands after a failed review and skips unbound credentials', async () => {
  const owner = { userId: 'owner', organizationId: 'org' };
  const reviewed: unknown[] = [];
  const service = new PlatformSearchSchedulesService(
    { warn: vi.fn() } as never,
    {
      async findAll() {
        return {
          docs: [
            { ...owner, brandId: 'old', externalId: 'sc-domain:old.example' },
            { ...owner, brandId: 'pending' },
            {
              ...owner,
              brandId: 'active',
              externalId: 'sc-domain:active.example',
            },
          ],
        };
      },
    } as never,
    {
      async review(scope: { brandId: string }) {
        if (scope.brandId === 'old') throw new Error('Revoked');
        reviewed.push(scope);
      },
    } as never,
  );
  expect(await service.syncOrganicSearch()).toEqual({
    completed: 1,
    failed: 1,
  });
  expect(reviewed).toEqual([
    { ...owner, brandId: 'active', siteUrl: 'sc-domain:active.example' },
  ]);
});
