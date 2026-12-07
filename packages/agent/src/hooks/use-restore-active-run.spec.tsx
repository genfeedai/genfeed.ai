import { useRestoreActiveRun } from '@genfeedai/agent/hooks/use-restore-active-run';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { selectActiveRun } from '@genfeedai/agent/stores/agent-chat.store.run';
import { DESKTOP_CLI_RUN_ID_PREFIX } from '@genfeedai/agent/utils/desktop-cli-agent-turn.util';
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

function Harness({
  activeRunId,
  activeThreadId,
  apiService,
}: {
  activeRunId: string | null;
  activeThreadId: string | null;
  apiService: AgentApiService;
}) {
  useRestoreActiveRun(apiService, activeThreadId, activeRunId);
  return null;
}

describe('useRestoreActiveRun', () => {
  beforeEach(() => {
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
  });

  it('does not clear a live local Desktop CLI run when the API has no workflow execution for it', async () => {
    const localRunId = `${DESKTOP_CLI_RUN_ID_PREFIX}turn-12345678`;
    useAgentChatStore.getState().setActiveThread('thread-1');
    useAgentChatStore.getState().setActiveRun(localRunId, {
      startedAt: '2026-12-05T10:00:00.000Z',
      status: 'running',
    });
    useAgentChatStore.getState().setIsGenerating(true);

    const getActiveWorkflowExecutions = vi.fn().mockResolvedValue([]);
    const apiService = {
      getActiveWorkflowExecutions,
    } as unknown as AgentApiService;

    render(
      <Harness
        activeRunId={localRunId}
        activeThreadId="thread-1"
        apiService={apiService}
      />,
    );

    await Promise.resolve();
    const activeRun = selectActiveRun(useAgentChatStore.getState());
    expect(activeRun.runId).toBe(localRunId);
    expect(activeRun.status).toBe('running');
    expect(activeRun.isGenerating).toBe(true);
    expect(getActiveWorkflowExecutions).not.toHaveBeenCalled();
  });

  it('still clears a stale hosted workflow run when the API reports no active execution', async () => {
    useAgentChatStore.getState().setActiveThread('thread-1');
    useAgentChatStore.getState().setActiveRun('exec-stale-1', {
      startedAt: '2026-12-05T10:00:00.000Z',
      status: 'running',
    });
    useAgentChatStore.getState().setIsGenerating(true);

    const getActiveWorkflowExecutions = vi.fn().mockResolvedValue([]);
    const apiService = {
      getActiveWorkflowExecutions,
    } as unknown as AgentApiService;

    render(
      <Harness
        activeRunId="exec-stale-1"
        activeThreadId="thread-1"
        apiService={apiService}
      />,
    );

    await waitFor(() => {
      const activeRun = selectActiveRun(useAgentChatStore.getState());
      expect(activeRun.runId).toBeNull();
      expect(activeRun.isGenerating).toBe(false);
    });
  });
});
