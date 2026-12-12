import { PostFollowUpAction } from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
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

function resource(attributes: Record<string, unknown>) {
  return { type: 'post-follow-up', id: 'f-1', attributes };
}

function response(attributes: Record<string, unknown>) {
  return { data: { data: resource(attributes) } };
}

describe('PostFollowUpsService', () => {
  let service: PostFollowUpsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PostFollowUpsService('token');
  });

  it('lists the follow-ups of a source post', async () => {
    mockInstance.get.mockResolvedValue({
      data: { data: [resource({ sourcePostId: 'post-1' })] },
    });

    const result = await service.findAll({
      brandId: 'brand-1',
      sourcePostId: 'post-1',
    });

    expect(mockInstance.get).toHaveBeenCalledWith('', {
      params: { brandId: 'brand-1', sourcePostId: 'post-1' },
      signal: undefined,
    });
    expect(result).toMatchObject([{ id: 'f-1', sourcePostId: 'post-1' }]);
  });

  it('plans a follow-up', async () => {
    mockInstance.post.mockResolvedValue(
      response({ status: 'awaiting_approval', reviewFingerprint: 'review-1' }),
    );
    const input = {
      action: PostFollowUpAction.QUOTE,
      commentary: 'More on this',
      delayMinutes: 60,
      destinationCredentialId: 'cred-1',
      sourcePostId: 'post-1',
    };

    await expect(service.post(input)).resolves.toMatchObject({
      id: 'f-1',
      status: 'awaiting_approval',
      reviewFingerprint: 'review-1',
    });

    expect(mockInstance.post).toHaveBeenCalledWith('', input);
  });

  it('approves with the fingerprint that was reviewed', async () => {
    mockInstance.post.mockResolvedValue(
      response({ status: 'scheduled', approvalCurrent: true }),
    );

    await expect(
      service.approve('f-1', 'fingerprint-abc'),
    ).resolves.toMatchObject({
      id: 'f-1',
      status: 'scheduled',
      approvalCurrent: true,
    });

    expect(mockInstance.post).toHaveBeenCalledWith('/f-1/approve', {
      reviewFingerprint: 'fingerprint-abc',
    });
  });

  it('closes a manual task as posted', async () => {
    mockInstance.post.mockResolvedValue(
      response({ status: 'published', receipt: { manualOutcome: 'posted' } }),
    );

    await expect(service.resolveManual('f-1', 'posted')).resolves.toMatchObject(
      { id: 'f-1', status: 'published', receipt: { manualOutcome: 'posted' } },
    );

    expect(mockInstance.post).toHaveBeenCalledWith('/f-1/resolve-manual', {
      outcome: 'posted',
    });
  });

  it('edits and cancels', async () => {
    mockInstance.patch.mockResolvedValue(
      response({ commentary: 'New words', approvalCurrent: false }),
    );
    mockInstance.delete.mockResolvedValue(response({ status: 'cancelled' }));

    await expect(
      service.patch('f-1', { commentary: 'New words' }),
    ).resolves.toMatchObject({
      id: 'f-1',
      commentary: 'New words',
      approvalCurrent: false,
    });
    await expect(service.cancel('f-1')).resolves.toMatchObject({
      id: 'f-1',
      status: 'cancelled',
    });

    expect(mockInstance.patch).toHaveBeenCalledWith('/f-1', {
      commentary: 'New words',
    });
    expect(mockInstance.delete).toHaveBeenCalledWith('/f-1');
  });
});
