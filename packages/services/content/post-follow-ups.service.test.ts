import { PostFollowUpsService } from '@services/content/post-follow-ups.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockInstance = {
  delete: vi.fn(),
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
};

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apiEndpoint: 'https://api.test.com' },
}));

vi.mock('@services/core/interceptor.service', () => ({
  HTTPBaseService: class MockHttpBaseService {
    public instance = mockInstance;

    static getBaseServiceInstance<T>(
      ServiceClass: new (token: string) => T,
      token: string,
    ): T {
      return new ServiceClass(token);
    }
  },
}));

vi.mock('@services/core/json-api', () => ({
  extractCollection: (document: { items?: unknown[] }) => document.items ?? [],
  extractResource: (document: { item?: unknown }) => document.item,
}));

describe('PostFollowUpsService', () => {
  let service: PostFollowUpsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PostFollowUpsService('token');
  });

  it('lists the follow-ups of a source post', async () => {
    mockInstance.get.mockResolvedValue({ data: { items: [{ id: 'f-1' }] } });

    const result = await service.findAll({
      brandId: 'brand-1',
      sourcePostId: 'post-1',
    });

    expect(mockInstance.get).toHaveBeenCalledWith('', {
      params: { brandId: 'brand-1', sourcePostId: 'post-1' },
      signal: undefined,
    });
    expect(result).toEqual([{ id: 'f-1' }]);
  });

  it('plans a follow-up', async () => {
    mockInstance.post.mockResolvedValue({ data: { item: { id: 'f-1' } } });
    const input = {
      action: 'quote',
      commentary: 'More on this',
      delayMinutes: 60,
      destinationCredentialId: 'cred-1',
      sourcePostId: 'post-1',
    } as never;

    await service.post(input);

    expect(mockInstance.post).toHaveBeenCalledWith('', input);
  });

  it('approves with the fingerprint that was reviewed', async () => {
    mockInstance.post.mockResolvedValue({ data: { item: { id: 'f-1' } } });

    await service.approve('f-1', 'fingerprint-abc');

    expect(mockInstance.post).toHaveBeenCalledWith('/f-1/approve', {
      reviewFingerprint: 'fingerprint-abc',
    });
  });

  it('closes a manual task as posted', async () => {
    mockInstance.post.mockResolvedValue({ data: { item: { id: 'f-1' } } });

    await service.resolveManual('f-1', 'posted');

    expect(mockInstance.post).toHaveBeenCalledWith('/f-1/resolve-manual', {
      outcome: 'posted',
    });
  });

  it('edits and cancels', async () => {
    mockInstance.patch.mockResolvedValue({ data: { item: { id: 'f-1' } } });
    mockInstance.delete.mockResolvedValue({ data: { item: { id: 'f-1' } } });

    await service.patch('f-1', { commentary: 'New words' });
    await service.cancel('f-1');

    expect(mockInstance.patch).toHaveBeenCalledWith('/f-1', {
      commentary: 'New words',
    });
    expect(mockInstance.delete).toHaveBeenCalledWith('/f-1');
  });
});
