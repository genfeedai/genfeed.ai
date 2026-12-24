import { useAgentThreadComputer } from '@genfeedai/agent/hooks/use-agent-thread-computer';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const KNOWN = { computer: null, permissionRequests: [] };

describe('useAgentThreadComputer', () => {
  it('never shows the computer of the thread that was open before', async () => {
    const apiService = {
      getThreadComputer: vi.fn(async (threadId: string) => {
        if (threadId !== 'thread-1') throw new Error('Not found');
        return KNOWN;
      }),
    };
    const { rerender, result } = renderHook(
      ({ threadId }: { threadId: string | null }) =>
        useAgentThreadComputer(apiService, threadId),
      { initialProps: { threadId: 'thread-1' as string | null } },
    );
    await waitFor(() => expect(result.current).toBe(KNOWN));

    rerender({ threadId: 'thread-2' });
    expect(result.current).toBeNull();
    const [, signal] = apiService.getThreadComputer.mock
      .calls[0] as unknown as [string, AbortSignal];
    expect(signal.aborted).toBe(true);

    rerender({ threadId: null });
    expect(result.current).toBeNull();
    expect(apiService.getThreadComputer).toHaveBeenCalledTimes(2);
  });
});
