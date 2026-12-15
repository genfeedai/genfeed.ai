import { ReconnectedAccountAnalyticsListener } from '@api/analytics/listeners/reconnected-account-analytics.listener';
import type { PostAnalyticsCollectionStateService } from '@api/analytics/services/post-analytics-collection-state.service';
import type { LoggerService } from '@libs/logger/logger.service';

const EVENT = {
  brandId: 'brand-1',
  credentialId: 'cred-1',
  organizationId: 'org-1',
  platform: 'instagram',
  userId: 'user-1',
};

describe('ReconnectedAccountAnalyticsListener', () => {
  const resumeAfterReconnect = vi.fn();
  const warn = vi.fn();
  const listener = new ReconnectedAccountAnalyticsListener(
    {
      resumeAfterReconnect,
    } as unknown as PostAnalyticsCollectionStateService,
    { warn } as unknown as LoggerService,
  );

  beforeEach(() => vi.resetAllMocks());

  it('resumes only the reconnected account in its own brand', async () => {
    await listener.handleCredentialConnected(EVENT);
    expect(resumeAfterReconnect).toHaveBeenCalledWith({
      brandId: 'brand-1',
      credentialId: 'cred-1',
      organizationId: 'org-1',
      platform: 'instagram',
      reconnectedAt: expect.any(Date),
    });
  });

  it('never fails the connect when resuming fails', async () => {
    resumeAfterReconnect.mockRejectedValue(new Error('database down'));
    await expect(
      listener.handleCredentialConnected(EVENT),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});
