import type { ClientService } from '@mcp/services/client.service';
import { handleAgentChatTool } from '@mcp/tools/agent-chat.tool';
import { describe, expect, it, vi } from 'vitest';

function clientReading(reply: Record<string, unknown>): ClientService {
  return {
    getChatReply: vi.fn().mockResolvedValue(reply),
  } as unknown as ClientService;
}

const read = (reply: Record<string, unknown>) =>
  handleAgentChatTool(clientReading(reply), 'get_chat_reply', {
    runId: 'run-1',
    threadId: 'thread-1',
  });

describe('get_chat_reply', () => {
  it('gives the answer in the text and the data', async () => {
    const result = await read({
      answer: 'Three hooks for Monday',
      runId: 'run-1',
      status: 'completed',
    });

    expect(result.content[0]?.text).toContain('Three hooks for Monday');
    expect(result).toMatchObject({
      structuredContent: { data: { status: 'completed' } },
    });
  });

  it('reports a failed run as an error', async () => {
    const result = await read({ error: 'boom', status: 'failed' });

    expect(result).toMatchObject({ isError: true });
  });

  it('asks for the run id', async () => {
    await expect(
      handleAgentChatTool(clientReading({}), 'get_chat_reply', {
        threadId: 'thread-1',
      }),
    ).rejects.toThrow('runId required');
  });
});
