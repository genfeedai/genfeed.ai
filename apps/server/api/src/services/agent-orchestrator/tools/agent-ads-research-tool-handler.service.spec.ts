import { AgentAdsResearchToolHandler } from '@api/services/agent-orchestrator/tools/agent-ads-research-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';

const CONTEXT: ToolExecutionContext = {
  organizationId: 'organization-1',
  userId: 'user-1',
};
const BRANDED_CONTEXT: ToolExecutionContext = {
  ...CONTEXT,
  brandId: 'brand-1',
};

function createAdsResearchService(overrides: Record<string, unknown> = {}) {
  return {
    createRemixWorkflow: vi.fn().mockResolvedValue({
      adPack: {},
      reviewRequired: true,
      workflowDescription: 'Draft remix workflow',
      workflowId: 'workflow-1',
      workflowName: 'Ad remix',
    }),
    generateAdPack: vi.fn().mockResolvedValue({
      assetCreativeBrief: 'Lead with the proof shot.',
      headlines: ['Proof in seven days'],
    }),
    getAdDetail: vi.fn(),
    listAds: vi.fn(),
    prepareCampaignForReview: vi.fn().mockResolvedValue({
      channel: 'feed',
      platform: 'meta',
      publishMode: 'paused',
      status: 'pending_review',
      workflowId: 'workflow-1',
    }),
    ...overrides,
  };
}

function createHandler(overrides: Record<string, unknown> = {}) {
  const adsResearchService = createAdsResearchService(overrides);
  const brandsService = { findOne: vi.fn().mockResolvedValue(null) };
  const membersService = { findOne: vi.fn().mockResolvedValue(null) };
  const handler = new AgentAdsResearchToolHandler(
    adsResearchService as never,
    brandsService as never,
    membersService as never,
  );

  return { adsResearchService, handler };
}

function readCtaHrefs(result: AgentToolResult): string[] {
  return (result.nextActions ?? []).flatMap((action) =>
    (action.ctas ?? [])
      .map((cta) => cta.href)
      .filter((href): href is string => typeof href === 'string'),
  );
}

describe('AgentAdsResearchToolHandler CTA hrefs', () => {
  // Every emitted href is a bare app path; AgentRouteRewriteService scopes it to
  // `/{orgSlug}/{brandSlug}` (or `/{orgSlug}/~`) before the result reaches the
  // UI. The bare path must therefore match a real route segment — the app has
  // no compatibility redirect for retired surfaces.
  it('points ads CTAs at the discovery ads routes', async () => {
    const { adsResearchService, handler } = createHandler({
      listAds: vi.fn().mockResolvedValue({
        connectedAds: [],
        filters: {},
        publicAds: [],
        summary: {
          connectedCount: 0,
          publicCount: 0,
          reviewPolicy: 'manual',
          selectedPlatform: 'meta',
        },
      }),
    });

    const result = await handler.listAdsResearch({}, CONTEXT);

    expect(adsResearchService.listAds).toHaveBeenCalled();
    expect(readCtaHrefs(result)).toEqual([
      '/discovery/ads/meta',
      '/discovery/ads',
    ]);
  });

  describe('what an ads search finds', () => {
    const response = (publicIds: string[]) => ({
      connectedAds: [],
      filters: {},
      publicAds: publicIds.map((id) => ({ id, source: 'public' })),
      summary: {
        connectedCount: 0,
        publicCount: publicIds.length,
        reviewPolicy: 'manual',
        selectedPlatform: 'all',
      },
    });

    it('finds saved ads that carry no industry', async () => {
      const { adsResearchService, handler } = createHandler({
        listAds: vi.fn(async (_org: string, filters: { industry?: string }) =>
          response(filters.industry ? [] : ['ad-1']),
        ),
      });

      const result = await handler.listAdsResearch(
        { industry: 'SaaS' },
        BRANDED_CONTEXT,
      );

      expect(result.data).toMatchObject({ publicAds: [{ id: 'ad-1' }] });
      expect(result.nextActions?.[0]).toMatchObject({
        description: expect.stringContaining(
          'No saved public ads are labelled "SaaS"',
        ),
        items: [{ id: 'ad-1' }],
      });
      expect(adsResearchService.listAds).toHaveBeenCalledTimes(2);
    });

    it('refuses a named brand it cannot find instead of searching without it', async () => {
      const { adsResearchService, handler } = createHandler({
        listAds: vi.fn().mockResolvedValue(response(['ad-1'])),
      });

      await expect(
        handler.listAdsResearch({ brandId: 'brand-gone' }, BRANDED_CONTEXT),
      ).rejects.toThrow('Brand was not found in this organization.');
      expect(adsResearchService.listAds).not.toHaveBeenCalled();
    });

    it('keeps the industry filter when it matches', async () => {
      const { adsResearchService, handler } = createHandler({
        listAds: vi.fn().mockResolvedValue(response(['ad-1'])),
      });

      const result = await handler.listAdsResearch(
        { industry: 'SaaS' },
        CONTEXT,
      );

      expect(adsResearchService.listAds).toHaveBeenCalledOnce();
      expect(result.nextActions?.[0]?.description).not.toContain('labelled');
    });

    it.each([
      ['all', 'Open the ads hub', 'ad account connected'],
      ['public', 'Open the ads hub', undefined],
      ['my_accounts', 'ad account connected', undefined],
    ])(
      'says what to do when a search of %s finds nothing',
      async (source, help, moreHelp) => {
        const { handler } = createHandler({
          listAds: vi.fn().mockResolvedValue(response([])),
        });

        const result = await handler.listAdsResearch(
          { industry: 'SaaS', source },
          CONTEXT,
        );

        const description = result.nextActions?.[0]?.description;
        expect(description).toMatch(/^No /);
        expect(description).toContain(help);
        if (moreHelp) expect(description).toContain(moreHelp);
        expect(result.data).toMatchObject({ resultSummary: description });
      },
    );
  });

  it('gives searches that show the same ads one card id', async () => {
    vi.useFakeTimers();
    try {
      const found = (platform: string, ids: string[]) => ({
        connectedAds: [],
        filters: {},
        publicAds: ids.map((id) => ({ id, source: 'public' })),
        summary: {
          connectedCount: 0,
          publicCount: ids.length,
          reviewPolicy: 'manual',
          selectedPlatform: platform,
        },
      });
      const { handler } = createHandler({
        listAds: vi
          .fn()
          .mockResolvedValueOnce(found('all', []))
          .mockResolvedValueOnce(found('meta', []))
          .mockResolvedValueOnce(found('meta', ['ad-1']))
          .mockResolvedValueOnce(found('meta', ['ad-2'])),
      });
      const ids: (string | undefined)[] = [];
      for (let search = 0; search < 4; search += 1) {
        const result = await handler.listAdsResearch({}, CONTEXT);
        ids.push(result.nextActions?.[0]?.id);
        vi.advanceTimersByTime(5_000);
      }

      expect(ids[1]).toBe(ids[0]);
      expect(new Set(ids).size).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands every ads read the calling key's brand limit", async () => {
    const limit = { allowedBrandIds: ['brand-1'], isApiKey: true };
    const refuseUnlimited = (position: number) =>
      vi.fn(async (...args: unknown[]) => {
        throw new Error(
          args[position] === limit ? 'limited read' : 'unlimited read',
        );
      });
    const { handler } = createHandler({
      createRemixWorkflow: refuseUnlimited(1),
      generateAdPack: refuseUnlimited(2),
      getAdDetail: refuseUnlimited(2),
      listAds: refuseUnlimited(2),
      prepareCampaignForReview: refuseUnlimited(1),
    });
    const context = { ...BRANDED_CONTEXT, apiKeyContext: limit };
    const params = { adId: 'ad-1', source: 'my_accounts' };

    await expect(handler.listAdsResearch({}, context)).rejects.toThrow(
      /^limited read/,
    );
    await expect(handler.getAdResearchDetail(params, context)).rejects.toThrow(
      /^limited read/,
    );
    await expect(handler.generateAdPack(params, context)).rejects.toThrow(
      /^limited read/,
    );
    await expect(
      handler.createAdRemixWorkflow(params, context),
    ).rejects.toThrow(/^limited read/);
    await expect(
      handler.prepareAdLaunchReview(params, context),
    ).rejects.toThrow(/^limited read/);
  });

  it('passes the resolved context brand through list and detail reads', async () => {
    const { adsResearchService, handler } = createHandler({
      getAdDetail: vi.fn().mockResolvedValue({
        channel: 'all',
        creative: {},
        id: 'public:x:ad-1',
        metrics: {},
        platform: 'x',
        source: 'public',
        sourceId: 'ad-1',
        title: 'Disclosure',
      }),
      listAds: vi.fn().mockResolvedValue({
        connectedAds: [],
        filters: {},
        publicAds: [],
        summary: {
          connectedCount: 0,
          publicCount: 0,
          reviewPolicy: 'manual',
          selectedPlatform: 'x',
        },
      }),
    });

    await handler.listAdsResearch({}, BRANDED_CONTEXT);
    await handler.getAdResearchDetail(
      { adId: 'ad-1', source: 'public' },
      BRANDED_CONTEXT,
    );

    expect(adsResearchService.listAds).toHaveBeenCalledWith(
      'organization-1',
      expect.objectContaining({ brandId: 'brand-1' }),
      undefined,
    );
    expect(adsResearchService.getAdDetail).toHaveBeenCalledWith(
      'organization-1',
      expect.objectContaining({ brandId: 'brand-1' }),
      undefined,
    );
  });

  it('points remix workflow CTAs at the automation workflows routes', async () => {
    const { handler } = createHandler();

    const result = await handler.createAdRemixWorkflow(
      { adId: 'ad-1', source: 'public' },
      CONTEXT,
    );

    expect(readCtaHrefs(result)).toEqual([
      '/automation/workflows/workflow-1',
      '/automation/workflows',
    ]);
  });

  it('points launch prep CTAs at the automation workflows and ads routes', async () => {
    const { handler } = createHandler();

    const result = await handler.prepareAdLaunchReview(
      { adId: 'ad-1', source: 'public' },
      CONTEXT,
    );

    expect(readCtaHrefs(result)).toEqual([
      '/automation/workflows/workflow-1',
      '/discovery/ads',
    ]);
  });

  it('never emits the retired /workflows surface', async () => {
    const { handler } = createHandler();

    const results = await Promise.all([
      handler.createAdRemixWorkflow(
        { adId: 'ad-1', source: 'public' },
        CONTEXT,
      ),
      handler.generateAdPack({ adId: 'ad-1', source: 'public' }, CONTEXT),
      handler.prepareAdLaunchReview(
        { adId: 'ad-1', source: 'public' },
        CONTEXT,
      ),
    ]);

    for (const href of results.flatMap(readCtaHrefs)) {
      expect(href.startsWith('/workflows')).toBe(false);
    }
  });

  it('names a deploy gate when ads research is not registered', async () => {
    const handler = new AgentAdsResearchToolHandler(
      undefined,
      { findOne: vi.fn() } as never,
      { findOne: vi.fn().mockResolvedValue(null) } as never,
    );
    const result = await handler.listAdsResearch({}, CONTEXT);
    expect(result.success).toBe(false);
    expect(result.error).toContain('deploy-gated');
    expect(result.error).toContain('Ads research');
  });

  it('uses the registered ads research service when constructor injection is empty', async () => {
    const listAds = vi.fn().mockResolvedValue({
      connectedAds: [],
      filters: {},
      publicAds: [],
      summary: {
        connectedCount: 0,
        publicCount: 1,
        reviewPolicy: 'manual',
        selectedPlatform: 'meta',
      },
    });
    const moduleRef = { get: vi.fn().mockReturnValue({ listAds }) };
    const handler = new AgentAdsResearchToolHandler(
      undefined,
      { findOne: vi.fn().mockResolvedValue(null) } as never,
      { findOne: vi.fn().mockResolvedValue(null) } as never,
      moduleRef as never,
    );

    const result = await handler.listAdsResearch({}, CONTEXT);

    expect(result.success).toBe(true);
    expect(listAds).toHaveBeenCalled();
    expect(moduleRef.get).toHaveBeenCalledWith(expect.any(Function), {
      strict: false,
    });
  });
});
