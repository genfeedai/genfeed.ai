import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('ToolRegistryService on a local CLI turn', () => {
  const client = {
    evaluateMcpToolResult: vi.fn(),
    executeAgentTool: vi.fn(),
    isApprovalRequired: vi.fn().mockResolvedValue(false),
  };
  const logger = createMockLogger();
  const registry = (localTurn?: { threadId: string; turnId: string }) =>
    new ToolRegistryService(
      client as unknown as ClientService,
      logger,
      'user',
      undefined,
      'standard',
      false,
      undefined,
      localTurn,
    );

  beforeEach(() => {
    vi.clearAllMocks();
    client.isApprovalRequired.mockResolvedValue(false);
    client.evaluateMcpToolResult.mockResolvedValue({ outcome: 'allowed' });
    client.executeAgentTool.mockResolvedValue({
      creditsUsed: 0,
      data: { posts: [] },
      success: true,
    });
  });

  it('sends the thread and turn with each agent tool call', async () => {
    await registry({ threadId: 'thread-1', turnId: 'turn-1' }).handleToolCall({
      arguments: { action: 'complete', input: { assetId: 'asset' } },
      name: 'upload_media',
    });

    expect(client.executeAgentTool).toHaveBeenCalledWith(
      'complete_media_upload',
      { assetId: 'asset' },
      { threadId: 'thread-1', turnId: 'turn-1' },
    );
  });

  it('sends no context on an ordinary call', async () => {
    await registry().handleToolCall({
      arguments: { action: 'complete', input: { assetId: 'asset' } },
      name: 'upload_media',
    });

    expect(client.executeAgentTool).toHaveBeenCalledWith(
      'complete_media_upload',
      { assetId: 'asset' },
      undefined,
    );
  });
});
