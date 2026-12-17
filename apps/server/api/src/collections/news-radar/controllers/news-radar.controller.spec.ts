import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { NewsRadarController } from '@api/collections/news-radar/controllers/news-radar.controller';
import type { NewsRadarService } from '@api/collections/news-radar/services/news-radar.service';
import { Timeframe } from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const scope = vi.hoisted(() => vi.fn());
vi.mock(
  '@api/helpers/interceptors/tenant-context/tenant-read-scope.context',
  () => ({ resolveTenantReadScope: scope }),
);

describe('NewsRadarController', () => {
  const radar = { read: vi.fn() };
  const user = {} as AuthenticatedUser;
  const controller = new NewsRadarController(
    radar as unknown as NewsRadarService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    scope.mockReturnValue({ brandId: 'brand-1', organizationId: 'org-1' });
  });

  it('reads the selected brand, not one the query names', async () => {
    await controller.getNewsRadar(user, Timeframe.H24);
    expect(radar.read).toHaveBeenCalledWith({
      brandId: 'brand-1',
      includeBuiltInFeeds: true,
      organizationId: 'org-1',
      timeframe: Timeframe.H24,
    });
  });

  it('refuses an unknown timeframe', async () => {
    await expect(
      controller.getNewsRadar(user, 'forever' as Timeframe.H24),
    ).rejects.toThrow(BadRequestException);
  });

  it('asks for a brand when none is selected', async () => {
    scope.mockReturnValue({ organizationId: 'org-1' });
    await expect(controller.getNewsRadar(user)).rejects.toThrow(
      BadRequestException,
    );
    expect(radar.read).not.toHaveBeenCalled();
  });
});
