import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A tool result is a union of several shapes; read the two fields these specs
// look at without asserting a type.
const structuredOf = (result: object): { genfeedCards?: unknown } | undefined =>
  Reflect.get(result, 'structuredContent');
const metaOf = (result: object): unknown => Reflect.get(result, '_meta');

describe('ToolRegistryService cards from the app', () => {
  const client = {
    evaluateMcpToolResult: vi.fn(),
    executeAgentTool: vi.fn(),
    isApprovalRequired: vi.fn().mockResolvedValue(false),
  };
  const logger = createMockLogger();
  const registry = () =>
    new ToolRegistryService(client as unknown as ClientService, logger, 'user');

  beforeEach(() => {
    vi.clearAllMocks();
    client.isApprovalRequired.mockResolvedValue(false);
    client.evaluateMcpToolResult.mockResolvedValue({ outcome: 'allowed' });
  });

  it('returns the clip project card of a clip run and keeps it out of the host metadata', async () => {
    client.executeAgentTool.mockResolvedValue({
      creditsUsed: 0,
      data: { projectId: 'p1', status: 'clipping' },
      nextActions: [
        {
          app: 'clipper',
          id: 'studio-project-clipper-p1',
          openHref: '/clipper/p1',
          projectId: 'p1',
          projectState: 'running',
          title: 'Launch clips',
          type: 'studio_project_card',
        },
      ],
      success: true,
    });

    const result = await registry().handleToolCall({
      arguments: { action: 'run', input: { projectId: 'p1' } },
      name: 'run_video_project',
    });

    expect(structuredOf(result)?.genfeedCards).toMatchObject({
      cards: [
        {
          linkLabel: 'Open in Clipper',
          title: 'Launch clips',
          url: 'https://app.genfeed.ai/clipper/p1',
        },
      ],
    });
    expect(metaOf(result)).toBeUndefined();
  });

  it('carries a measured opening into a fresh draft without editing its source', async () => {
    const tools = registry();
    const input = {
      brandId: 'brand-a',
      metric: 'hooks',
      period: '7d',
      minOutlierTier: 'breakout',
    };
    const hook = {
      text: 'Why now?',
      sourcePostIds: ['p1'],
      avgViews: 50,
      postCount: 1,
    };
    client.executeAgentTool.mockImplementation(async (name: string) => {
      if (name === 'get_brands')
        return {
          success: true,
          data: { brands: [{ id: input.brandId, label: 'Acme' }] },
        };
      if (name === 'get_analytics')
        return {
          success: true,
          creditsUsed: 0,
          data: { hooks: [hook], brandId: input.brandId },
        };
      if (name === 'create_post')
        return { success: true, creditsUsed: 0, data: { id: 'draft-1' } };
      throw new Error(`Unexpected tool ${name}`);
    });
    const result = await tools.handleToolCall({
      name: 'get_insights',
      arguments: { action: 'overview', input },
    });
    const data = Reflect.get(result, 'structuredContent').data;
    expect(data).toMatchObject({ brandId: input.brandId, hooks: [hook] });
    const draft = { brandId: data.brandId, content: data.hooks[0].text };
    const saved = await tools.handleToolCall({
      name: 'save_post',
      arguments: { action: 'post', input: draft },
    });
    expect(saved).toMatchObject({
      structuredContent: { data: { id: 'draft-1' } },
    });
    expect(
      client.executeAgentTool.mock.calls
        .filter(([name]) => name !== 'get_brands')
        .map((call) => call.slice(0, 2)),
    ).toEqual([
      ['get_analytics', input],
      ['create_post', draft],
    ]);
  });

  it('returns dated caption openings under the existing trends action', async () => {
    const captionOpenings = {
      niche: 'ai',
      groups: [
        {
          type: 'question',
          formula: 'How do you [task]?',
          creatorCount: 3,
          medianMultiple: 7,
          oldestCountsReadAt: '2026-12-10T00:00:00Z',
          newestCountsReadAt: '2026-12-22T00:00:00Z',
          examples: [
            {
              creator: 'pixel',
              caption: 'How do you use AI?',
              url: 'https://example.test/one',
            },
          ],
        },
      ],
    };
    client.executeAgentTool.mockImplementation(async (name, input) => {
      if (name !== 'get_trends' || input.outlierNiche !== 'ai')
        throw new Error('Wrong trends read');
      return {
        creditsUsed: 0,
        data: { captionOpenings, trends: [] },
        success: true,
      };
    });
    const result = await registry().handleToolCall({
      arguments: { action: 'trends', input: { outlierNiche: 'ai' } },
      name: 'get_insights',
    });
    expect(structuredOf(result)).toMatchObject({ data: { captionOpenings } });
  });

  it('returns the trends card for the insights tool', async () => {
    client.executeAgentTool.mockResolvedValue({
      creditsUsed: 0,
      data: { count: 1, trends: [] },
      nextActions: [
        {
          id: 'trends-all-1',
          posts: [
            {
              id: 'out-1',
              platform: 'twitter',
              source: 'outlier',
              title: 'Night shift',
              views: 1200,
            },
          ],
          primaryCta: { href: '/discovery/trends', label: 'Open trends' },
          title: 'Trends in AI',
          type: 'post_list_card',
        },
      ],
      success: true,
    });

    const result = await registry().handleToolCall({
      arguments: { action: 'trends', input: {} },
      name: 'get_insights',
    });

    expect(structuredOf(result)?.genfeedCards).toMatchObject({
      title: 'Trends',
      cards: [
        {
          posts: [
            {
              stats: [{ label: 'views', value: '1.2k' }],
              text: 'Night shift',
            },
          ],
          title: 'Trends in AI',
        },
      ],
    });
  });

  it('gives the news read under get_insights its card', async () => {
    client.executeAgentTool.mockResolvedValue({
      creditsUsed: 0,
      data: { count: 1, items: [] },
      nextActions: [
        {
          id: 'news-brand-1',
          outcomeBullets: ['A roaster opens · Coffee Weekly'],
          primaryCta: { href: '/discovery/news', label: 'Open news' },
          summaryText: 'Found 1 story.',
          title: 'News loaded',
          type: 'completion_summary_card',
        },
      ],
      success: true,
    });

    const result = await registry().handleToolCall({
      arguments: { action: 'news', input: {} },
      name: 'get_insights',
    });

    expect(structuredOf(result)?.genfeedCards).toMatchObject({
      title: 'News',
      cards: [{ title: 'News loaded' }],
    });
  });
});
