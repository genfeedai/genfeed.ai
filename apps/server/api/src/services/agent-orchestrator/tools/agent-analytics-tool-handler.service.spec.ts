import { describe, expect, it } from 'vitest';
import { AgentAnalyticsToolHandler } from './agent-analytics-tool-handler.service';

describe('brand analytics without a conversation thread', () => {
  const handler = new AgentAnalyticsToolHandler(
    {
      findOneSelect: async ({ id }: { id: string }) => ({
        brandId: id === 'outside' ? 'other' : 'permitted',
      }),
    } as never,
    {
      async getViralHooks(
        start: string,
        end: string,
        brand: string,
        org: string,
        tier?: string,
        post?: string,
      ) {
        expect(brand).toBe('permitted');
        expect(org).toBe('org');
        const expectedStart = new Date(end);
        expectedStart.setDate(expectedStart.getDate() - 7);
        expect(
          Math.abs(Date.parse(start) - expectedStart.getTime()),
        ).toBeLessThan(1000);
        if (post === 'missing')
          return { videos: [], analysis: { hookEffectiveness: [] } };
        expect([tier, post]).toEqual(['breakout', 'p1']);
        return {
          videos: [
            {
              id: 'p1',
              hook: 'Why now?',
              description: 'Private body',
              platforms: ['twitter'],
            },
          ],
          analysis: {
            hookEffectiveness: [
              {
                hook: 'why now?',
                postCount: 1,
                avgViews: 50,
                avgEngagement: 4,
              },
            ],
          },
        };
      },
    } as never,
    {
      getPostAnalyticsSummary: async (id: string) => ({
        platforms: id === 'pending' ? {} : { twitter: { totalViews: 0 } },
        totalImpressions: { 'text-post': 15, video: 121 }[id] ?? null,
        totalViews: id === 'video' ? 31 : 0,
        totalComments: 0,
        totalLikes: 0,
        avgEngagementRate: 0,
      }),
    } as never,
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

  const input = {
    metric: 'hooks',
    period: '7d',
    brandId: 'permitted',
    minOutlierTier: 'breakout',
    postId: 'p1',
  };
  it('returns measured openings for a new draft without exposing full post bodies', async () => {
    const result = await handler.getAnalytics(input, actor);
    expect(result).toMatchObject({
      success: true,
      creditsUsed: 0,
      data: {
        brandId: 'permitted',
        hooks: [
          {
            text: 'Why now?',
            lever: 'curiosity',
            postCount: 1,
            avgViews: 50,
            avgEngagement: 4,
            sourcePostIds: ['p1'],
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain('Private body');
  });
  it('never invents hooks for an empty result', async () => {
    await expect(
      handler.getAnalytics({ ...input, postId: 'missing' }, actor),
    ).resolves.toMatchObject({ data: { hooks: [] } });
  });
  it('rejects unauthorized and mismatched brands and invalid filters', async () => {
    await expect(
      handler.getAnalytics({ ...input, brandId: 'other' }, actor),
    ).rejects.toThrow('Brand denied');
    await expect(
      handler.getAnalytics(input, { ...actor, brandId: 'other' }),
    ).rejects.toThrow(/selected brand/);
    await expect(
      handler.getAnalytics({ ...input, minOutlierTier: 'bogus' }, actor),
    ).rejects.toThrow(/minOutlierTier/);
  });

  it('distinguishes a missing observation from a measured zero', async () => {
    const missing = await handler.getAnalytics({ postId: 'pending' }, actor);
    expect(missing.data).toMatchObject({
      postId: 'pending',
      metricsAvailable: false,
      summary: null,
    });
    expect(missing.nextActions).toBeUndefined();
    const measured = await handler.getAnalytics({ postId: 'measured' }, actor);
    expect(measured.data).toMatchObject({
      metricsAvailable: true,
      summary: { totalViews: 0 },
    });
  });
  it.each([
    ['measured', [['Views', 0]]],
    ['text-post', [['Impressions', 15]]],
    [
      'video',
      [
        ['Views', 31],
        ['Impressions', 121],
      ],
    ],
  ])('labels how often a %s was seen', async (postId, expected) => {
    const result = await handler.getAnalytics({ postId }, actor);
    const card = result.nextActions?.[0] as
      | { metrics: { items: { label: string; value: number }[] } }
      | undefined;
    expect(
      card?.metrics.items
        .filter(({ label }) => ['Views', 'Impressions'].includes(label))
        .map(({ label, value }) => [label, value]),
    ).toEqual(expected);
  });
  it('checks source post access even without a thread', async () => {
    await expect(
      handler.getAnalytics({ postId: 'outside' }, actor),
    ).rejects.toThrow('Brand denied');
    await expect(
      handler.getAnalytics({ postId: 'measured', brandId: 'other' }, actor),
    ).rejects.toThrow(/selected brand/);
  });
});
