import { describe, expect, it } from 'vitest';
import { AgentAnalyticsToolHandler } from './agent-analytics-tool-handler.service';

describe('organic search without a conversation thread', () => {
  const handler = new AgentAnalyticsToolHandler(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    undefined,
    {
      async assertBrandAuthorized(brand: string, actor: { apiKeyId?: string }) {
        if (brand !== 'permitted' || actor.apiKeyId !== 'key')
          throw new Error('Brand denied');
      },
    } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      async read({ brandId }: { brandId: string }) {
        return { properties: [brandId] };
      },
    } as never,
    {
      read: async (actor: { userId: string }, brandId: string) => ({
        brief: { hit: actor.userId + brandId },
      }),
    } as never,
  );
  const actor = {
    organizationId: 'org',
    userId: 'owner',
    apiKeyContext: { apiKeyId: 'key', isApiKey: true },
  };
  it('returns the saved brief for the caller and selected brand', async () => {
    expect(
      await handler.getAnalytics(
        { metric: 'daily_brief', brandId: 'permitted' },
        actor,
      ),
    ).toMatchObject({
      success: true,
      data: { brief: { hit: 'ownerpermitted' } },
    });
  });
  it('refuses another brand even when the owner has a credential there', async () => {
    await expect(
      handler.getAnalytics(
        { metric: 'organic_search', brandId: 'other' },
        actor,
      ),
    ).rejects.toThrow('Brand denied');
  });
  it('returns only the authorized property list', async () => {
    await expect(
      handler.getAnalytics(
        { metric: 'organic_search', brandId: 'permitted' },
        actor,
      ),
    ).resolves.toMatchObject({
      success: true,
      data: { properties: ['permitted'] },
    });
  });
});
