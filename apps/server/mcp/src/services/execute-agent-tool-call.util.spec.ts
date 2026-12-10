import { executeAgentToolCall } from '@mcp/services/execute-agent-tool-call.util';
import { describe, expect, it, vi } from 'vitest';

const client = () => ({
  executeAgentTool: vi.fn().mockResolvedValue({ success: true }),
});

describe('executeAgentToolCall', () => {
  it('asks for the logo on brand and account reads only', async () => {
    const api = client();

    await executeAgentToolCall(api, 'get_account', {}, undefined, undefined);
    await executeAgentToolCall(api, 'get_posts', {}, undefined, undefined);

    expect(api.executeAgentTool).toHaveBeenNthCalledWith(
      1,
      'get_account',
      { includeLogo: true },
      undefined,
    );
    expect(api.executeAgentTool).toHaveBeenNthCalledWith(
      2,
      'get_posts',
      {},
      undefined,
    );
  });

  it('passes the approved approval as the call context', async () => {
    const api = client();

    await executeAgentToolCall(
      api,
      'save_post',
      { a: 1 },
      'approval-1',
      undefined,
    );

    expect(api.executeAgentTool).toHaveBeenCalledWith(
      'save_post',
      { a: 1 },
      { approvedApprovalId: 'approval-1' },
    );
  });
});
