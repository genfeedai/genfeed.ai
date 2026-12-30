import { SocialInboxIngestionService } from '@api/collections/social-inbox/services/social-inbox-ingestion.service';
import { describe, expect, it, vi } from 'vitest';

describe('SocialInboxIngestionService.findConnectedCredentials', () => {
  async function whereFor(platform: 'FACEBOOK' | 'INSTAGRAM') {
    const findMany = vi.fn(async (_args: { where: unknown }) => []);
    const service = new SocialInboxIngestionService(
      { credential: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await service.findConnectedCredentials(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      platform,
    );
    return findMany.mock.calls[0]?.[0].where;
  }

  it('skips a Facebook login that has no Page, because it has no inbox', async () => {
    expect(await whereFor('FACEBOOK')).toMatchObject({
      externalId: { not: null },
      isConnected: true,
    });
  });

  it('reads every connected account of another platform', async () => {
    expect(await whereFor('INSTAGRAM')).not.toHaveProperty('externalId');
  });
});
