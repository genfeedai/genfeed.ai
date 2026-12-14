import type { LoggerService } from '@libs/logger/logger.service';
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
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const registry = () =>
    new ToolRegistryService(
      client as unknown as ClientService,
      logger as unknown as LoggerService,
      'user',
    );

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

  it('returns the trends card for the insights tool', async () => {
    client.executeAgentTool.mockResolvedValue({
      creditsUsed: 0,
      data: { count: 1, trends: [] },
      nextActions: [
        {
          id: 'trends-all-1',
          outcomeBullets: ['Hooks · score 90'],
          primaryCta: { href: '/discovery/trends', label: 'Open trends' },
          summaryText: 'Loaded 1 trend.',
          title: 'Trends loaded',
          type: 'completion_summary_card',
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
      cards: [{ title: 'Trends loaded' }],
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
