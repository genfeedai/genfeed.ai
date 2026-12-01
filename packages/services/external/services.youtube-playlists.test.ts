import { ServicesService } from '@services/external/services.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockInstance = {
  get: vi.fn(),
};

vi.mock('@services/core/base.service', () => ({
  BaseService: class MockBaseService {
    public instance = mockInstance;
  },
}));

describe('ServicesService YouTube playlists', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInstance.get.mockResolvedValue({
      data: { data: [{ id: 'PL1', title: 'Demos' }] },
    });
  });

  it('reads the playlists of the connected channel from the canonical route', async () => {
    const controller = new AbortController();
    const service = new ServicesService('youtube', 'token');

    const playlists = await service.getYouTubePlaylists(
      'brand-1',
      'credential-1',
      controller.signal,
    );

    expect(mockInstance.get).toHaveBeenCalledWith('playlists', {
      params: { brandId: 'brand-1', credentialId: 'credential-1' },
      signal: controller.signal,
    });
    expect(playlists).toEqual([{ id: 'PL1', title: 'Demos' }]);
  });
});
