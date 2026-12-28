import { AgentNewsToolHandler } from '@api/services/agent-orchestrator/tools/agent-news-tool-handler.service';

const ACME = { id: 'brand-1', label: 'Acme' };
const BETA = { id: 'brand-2', label: 'Beta' };
const ctx = { organizationId: 'org-1' } as never;
const STORY = {
  id: 'story-1',
  matchedTerms: ['coffee'],
  origin: 'rss',
  sourceName: 'Coffee Weekly',
  title: 'A roaster opens',
  url: 'https://news.example/roaster',
};

function handlerWith(
  options: {
    brands?: Array<{ id: string; label: string }>;
    items?: unknown[];
    nicheTerms?: string[];
  } = {},
) {
  const items = options.items ?? [STORY];
  const read = vi.fn().mockResolvedValue({
    items,
    summary: {
      feedCount: 0,
      nicheTerms: options.nicheTerms ?? ['coffee'],
      totalItems: items.length,
    },
  });
  const handler = new AgentNewsToolHandler(
    { read } as never,
    {
      listChoices: vi.fn().mockResolvedValue(options.brands ?? [ACME]),
    } as never,
  );
  return { handler, read };
}

describe('AgentNewsToolHandler', () => {
  it("reads the organization's only brand for the last 7 days by default", async () => {
    const { handler, read } = handlerWith();

    const result = await handler.getNews({}, ctx);

    expect(read).toHaveBeenCalledWith({
      brandId: 'brand-1',
      includeBuiltInFeeds: true,
      organizationId: 'org-1',
      timeframe: '7d',
    });
    expect(result).toMatchObject({
      creditsUsed: 0,
      data: { brand: ACME, count: 1, items: [STORY], timeframe: '7d' },
      nextActions: [
        {
          items: [
            {
              details: ['Coffee Weekly'],
              href: 'https://news.example/roaster',
              id: 'story-1',
              title: 'A roaster opens',
            },
          ],
          primaryCta: { href: '/discovery/news' },
          summaryText:
            '1 story in the last 7 days. Open news to draft from one.',
          title: 'News for Acme',
        },
      ],
      success: true,
    });
  });

  it('asks which brand when there are several and none is named', async () => {
    const { handler, read } = handlerWith({ brands: [ACME, BETA] });

    const result = await handler.getNews({}, ctx);

    expect(result.success).toBe(false);
    expect(result.error).toContain('Beta (brand-2)');
    expect(read).not.toHaveBeenCalled();
  });

  it('prefers the named brand over the brand of the thread', async () => {
    const { handler, read } = handlerWith({ brands: [ACME, BETA] });

    await handler.getNews({ brandId: 'brand-2', timeframe: '24h' }, {
      brandId: 'brand-1',
      organizationId: 'org-1',
    } as never);

    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-2', timeframe: '24h' }),
    );
  });

  it('refuses a brand of another organization without reading it', async () => {
    const { handler, read } = handlerWith();

    const result = await handler.getNews({ brandId: 'elsewhere' }, ctx);

    expect(result).toMatchObject({
      error: 'Brand not found in this organization.',
      success: false,
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('says what to fill in when the brand has no niche', async () => {
    const { handler } = handlerWith({ items: [], nicheTerms: [] });

    const result = await handler.getNews({}, ctx);

    expect((result.data as { note: string }).note).toContain(
      'no niche to rank news on',
    );
    expect(result.nextActions?.[0]).toMatchObject({
      items: [],
      summaryText:
        'No story in the last 7 days. Open news to check the niche and feeds it reads.',
    });
  });
});
