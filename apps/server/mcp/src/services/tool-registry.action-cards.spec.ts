import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

    expect(result.structuredContent?.genfeedCards).toMatchObject({
      cards: [
        {
          linkLabel: 'Open in Clipper',
          title: 'Launch clips',
          url: 'https://app.genfeed.ai/clipper/p1',
        },
      ],
    });
    expect(result._meta).toBeUndefined();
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

    expect(result.structuredContent?.genfeedCards).toMatchObject({
      title: 'Trends',
      cards: [{ title: 'Trends loaded' }],
    });
  });
});
