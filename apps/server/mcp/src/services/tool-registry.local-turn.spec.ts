import { AsyncLocalStorage } from 'node:async_hooks';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('ToolRegistryService on a local CLI turn', () => {
  const organizationScope = new AsyncLocalStorage<string>();
  const client = {
    evaluateMcpToolResult: vi.fn(),
    executeAgentTool: vi.fn(),
    getThreadOrganizationId: vi.fn(),
    isApprovalRequired: vi.fn().mockResolvedValue(false),
    runInOrganization: <T>(organizationId: string, work: () => Promise<T>) =>
      organizationScope.run(organizationId, work),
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
    client.getThreadOrganizationId.mockImplementation(
      async (threadId: string) => `org-of-${threadId}`,
    );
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

  it('runs each tool in the organization of the thread', async () => {
    const organizations: Array<string | undefined> = [];
    client.executeAgentTool.mockImplementation(async () => {
      organizations.push(organizationScope.getStore());
      return { creditsUsed: 0, data: {}, success: true };
    });
    const call = {
      arguments: { action: 'complete', input: { assetId: 'asset' } },
      name: 'upload_media',
    };

    await registry({ threadId: 'thread-1', turnId: 'turn-1' }).handleToolCall(
      call,
    );
    await registry().handleToolCall(call);

    expect(organizations).toEqual(['org-of-thread-1', undefined]);
  });

  it('runs nothing when the thread is not the caller’s to open', async () => {
    const ran: string[] = [];
    client.executeAgentTool.mockImplementation(async (name: string) => {
      ran.push(name);
      return { creditsUsed: 0, data: {}, success: true };
    });
    client.getThreadOrganizationId.mockRejectedValue(
      new Error('This conversation could not be opened'),
    );

    const result = await registry({
      threadId: 'thread-1',
      turnId: 'turn-1',
    }).handleToolCall({
      arguments: { action: 'complete', input: { assetId: 'asset' } },
      name: 'upload_media',
    });

    expect(result).toMatchObject({ isError: true });
    expect(ran).toEqual([]);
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
