import type { AgentProposedPlan } from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createUiActionRunSettler } from './agent-chat-stream.plan-review';

const awaitingPlan: AgentProposedPlan = {
  awaitingApproval: true,
  content: 'Draft three posts',
  createdAt: '2026-12-21T09:00:00.000Z',
  id: 'plan-1766300000000',
  status: 'awaiting_approval',
  updatedAt: '2026-12-21T09:00:00.000Z',
};

const approvedPlan: AgentProposedPlan = {
  ...awaitingPlan,
  awaitingApproval: false,
  lastReviewAction: 'approve',
  status: 'approved',
  updatedAt: '2026-12-21T09:00:05.000Z',
};

function snapshotApi(plan: AgentProposedPlan | null) {
  const getThreadSnapshot = vi.fn().mockResolvedValue({
    activeRun: null,
    latestProposedPlan: plan,
  });
  return {
    apiService: { getThreadSnapshot } as unknown as Pick<
      AgentApiService,
      'getThreadSnapshot'
    >,
    getThreadSnapshot,
  };
}

function trackRun(action: string) {
  useAgentChatStore.getState().trackUiActionRun('thread-1', {
    action,
    runId: 'exec-1',
    sourceId: awaitingPlan.id,
  });
}

describe('createUiActionRunSettler', () => {
  beforeEach(() => {
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.setState({
      activeThreadId: 'thread-1',
      latestProposedPlan: awaitingPlan,
    });
  });

  it('reads the plan as approved when its run fails after the approval was recorded', async () => {
    const { apiService } = snapshotApi(approvedPlan);
    trackRun('approve_plan');

    createUiActionRunSettler(apiService)('thread-1', 'exec-1', {
      error: 'Model unavailable',
      status: 'failed',
    });

    expect(
      useAgentChatStore.getState().uiActionRunsByThread['thread-1']?.['exec-1']
        ?.status,
    ).toBe('failed');
    await vi.waitFor(() =>
      expect(useAgentChatStore.getState().latestProposedPlan?.status).toBe(
        'approved',
      ),
    );
  });

  it('keeps the plan awaiting review when the thread still has it awaiting', async () => {
    const { apiService, getThreadSnapshot } = snapshotApi(awaitingPlan);
    trackRun('approve_plan');

    createUiActionRunSettler(apiService)('thread-1', 'exec-1', {
      status: 'cancelled',
    });

    await vi.waitFor(() => expect(getThreadSnapshot).toHaveBeenCalled());
    expect(useAgentChatStore.getState().latestProposedPlan?.status).toBe(
      'awaiting_approval',
    );
  });

  it('leaves another thread’s plan alone when the user moved on', async () => {
    const { apiService, getThreadSnapshot } = snapshotApi(approvedPlan);
    trackRun('approve_plan');

    createUiActionRunSettler(apiService)('thread-1', 'exec-1', {
      status: 'failed',
    });
    useAgentChatStore.setState({ activeThreadId: 'thread-2' });

    await vi.waitFor(() => expect(getThreadSnapshot).toHaveBeenCalled());
    await Promise.resolve();
    expect(useAgentChatStore.getState().latestProposedPlan?.status).toBe(
      'awaiting_approval',
    );
  });

  it('reads nothing back when a duplicate approval fails behind one that succeeded', () => {
    const { apiService, getThreadSnapshot } = snapshotApi(approvedPlan);
    const settle = createUiActionRunSettler(apiService);
    trackRun('approve_plan');
    useAgentChatStore.getState().trackUiActionRun('thread-1', {
      action: 'approve_plan',
      runId: 'exec-2',
      sourceId: awaitingPlan.id,
    });

    settle('thread-1', 'exec-1', { status: 'completed' });
    settle('thread-1', 'exec-2', {
      error: 'This plan has already been approved.',
      status: 'failed',
    });

    expect(getThreadSnapshot).not.toHaveBeenCalled();
  });

  it('reads nothing back for a completed review or another card action', () => {
    const { apiService, getThreadSnapshot } = snapshotApi(approvedPlan);
    const settle = createUiActionRunSettler(apiService);

    trackRun('approve_plan');
    settle('thread-1', 'exec-1', { status: 'completed' });
    useAgentChatStore.getState().trackUiActionRun('thread-1', {
      action: 'publish_post',
      runId: 'exec-2',
      sourceId: 'post-1',
    });
    settle('thread-1', 'exec-2', { status: 'failed' });
    settle('thread-1', 'exec-unknown', { status: 'failed' });

    expect(getThreadSnapshot).not.toHaveBeenCalled();
  });
});
