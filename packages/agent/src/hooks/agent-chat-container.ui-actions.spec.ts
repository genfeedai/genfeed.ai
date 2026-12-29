import type { AgentRunHandoff } from '@genfeedai/agent/hooks/agent-chat-stream.types';
import type {
  AgentProposedPlan,
  AgentThread,
  AgentThreadUiActionState,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import type { AgentPageContextState } from '@genfeedai/agent/utils/agent-page-context.util';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  findUiActionState,
  type HandleUiActionDeps,
  handleAgentUiAction,
  hasPendingPlanReview,
  resolveReviewedPlan,
} from './agent-chat-container.ui-actions';
import { AGENT_DRAFT_SUGGESTION_EVENT } from './use-agent-draft-context';

function makeThread(
  id: string,
  overrides: Partial<AgentThread> = {},
): AgentThread {
  return {
    brandId: 'brand-1',
    contextVersion: 3,
    createdAt: '2026-03-20T10:00:00.000Z',
    id,
    status: AgentThreadStatus.ACTIVE,
    title: 'Thread',
    updatedAt: '2026-03-20T10:00:00.000Z',
    ...overrides,
  } as AgentThread;
}

interface UiActionRequest {
  action: string;
  options: unknown;
  payload: unknown;
  threadId: string;
}

/**
 * The chat container around the action: what the person sees of it, the
 * requests it sent, and where the thread's event stream stands.
 *
 * The api has no read methods: a ui-action must never poll messages or its
 * execution, since its result arrives on the thread's event stream.
 */
function openContainer(overrides: Partial<HandleUiActionDeps> = {}) {
  const container = {
    activeAction: null as string | null,
    /** What the server answers a request with, or throws. */
    answer: async (): Promise<unknown> => ({
      executionId: 'exec-1',
      status: 'queued',
      threadId: 'thread-1',
    }),
    error: null as string | null,
    isAtLatestTurn: false,
    prompts: [] as string[],
    /** The action shown as running while a request or prompt is on its way. */
    runningDuringRequest: null as string | null,
    requests: [] as UiActionRequest[],
    /** `live` applies events as they arrive; `held` keeps them for a run. */
    stream: 'live' as unknown,
  };
  const deps: HandleUiActionDeps = {
    activeThreadId: 'thread-1',
    activeUiAction: null,
    adoptRun: ({ threadId }, runId, startedAt, options) => {
      container.stream = { options, runId, startedAt, threadId };
    },
    apiService: {
      respondToUiAction: async (
        threadId: string,
        action: string,
        payload: unknown,
        _signal: undefined,
        options: unknown,
      ) => {
        container.requests.push({ action, options, payload, threadId });
        container.runningDuringRequest = container.activeAction;
        // A result can outrun the ack, so events must already be held here.
        expect(container.stream).toEqual({ heldFor: threadId });
        return container.answer();
      },
    } as unknown as AgentApiService,
    beginRunHandoff: (threadId): AgentRunHandoff => {
      container.stream = { heldFor: threadId };
      return {
        generation: 1,
        preAssistantIds: new Set(),
        previousPending: null,
        previousRunId: null,
        threadId,
      };
    },
    cancelRunHandoff: () => {
      container.stream = 'live';
    },
    followLatestTurn: () => {
      container.isAtLatestTurn = true;
    },
    isBusy: false,
    isReadOnly: false,
    sendMessage: async (content) => {
      container.prompts.push(content);
      container.runningDuringRequest = container.activeAction;
    },
    setActiveUiAction: (action) => {
      container.activeAction = action;
    },
    setError: (error) => {
      container.error = error;
    },
    threads: [makeThread('thread-1')],
    ...overrides,
  };
  return { container, deps };
}

function uiActionStates(threadId = 'thread-1') {
  return useAgentChatStore.getState().uiActionStatesByThread[threadId];
}

describe('handleAgentUiAction', () => {
  beforeEach(() => {
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.setState({ activeThreadId: 'thread-1' });
  });

  it.each([
    [
      'a read-only thread',
      'approve_plan',
      {},
      { isReadOnly: true },
      'Archived threads are read-only.',
    ],
    [
      'a follow-up without a prompt',
      'send_prompt',
      { prompt: '  ' },
      {},
      'No follow-up prompt is available for this action.',
    ],
    [
      'an empty draft',
      'apply_to_draft',
      { text: '  ' },
      {},
      'No generated text is available for this action.',
    ],
    [
      'a draft with no writing surface open',
      'apply_to_draft',
      { text: 'New copy' },
      {},
      'Open a writing surface before applying text to a draft.',
    ],
    [
      'no open thread',
      'approve_plan',
      {},
      { activeThreadId: null },
      'No active thread selected.',
    ],
  ])(
    'refuses %s and says why',
    async (_case, action, payload, state, error) => {
      const { container, deps } = openContainer(state);

      expect(await handleAgentUiAction(action, payload, deps)).toBe(false);
      expect(container).toMatchObject({ error, prompts: [], requests: [] });
    },
  );

  it('sends a follow-up prompt as the next turn and scrolls to it', async () => {
    const { container, deps } = openContainer();

    expect(
      await handleAgentUiAction(
        'send_prompt',
        { prompt: '  Retry with a new angle  ' },
        deps,
      ),
    ).toBe(true);

    expect(container).toMatchObject({
      activeAction: null,
      error: null,
      isAtLatestTurn: true,
      prompts: ['Retry with a new angle'],
      runningDuringRequest: 'send_prompt',
    });
  });

  it('shows why a follow-up prompt was not sent', async () => {
    const { container, deps } = openContainer({
      sendMessage: async () => {
        throw new Error('Offline');
      },
    });

    expect(
      await handleAgentUiAction('send_prompt', { prompt: 'Retry' }, deps),
    ).toBe(false);
    expect(container).toMatchObject({ activeAction: null, error: 'Offline' });
  });

  it.each([
    ['send_prompt', { activeUiAction: 'other_action' }],
    ['send_prompt', { isBusy: true }],
    ['approve_plan', { activeUiAction: 'other_action' }],
    ['approve_plan', { isBusy: true }],
  ])('quietly ignores %s during %o', async (action, state) => {
    const { container, deps } = openContainer(state);

    expect(await handleAgentUiAction(action, { prompt: 'Retry' }, deps)).toBe(
      false,
    );
    expect(container).toMatchObject({ error: null, prompts: [], requests: [] });
  });

  it.each([
    [undefined, 'append'],
    ['Old copy', 'replace-selection'],
  ])(
    'hands the text to the open writing surface (selected: %s)',
    async (selectedText, mode) => {
      useAgentChatStore.setState({
        pageContext: { selectedText } as AgentPageContextState,
      });
      const { container, deps } = openContainer();
      const suggestions: unknown[] = [];
      const takeSuggestion = (event: Event) => {
        suggestions.push((event as CustomEvent).detail);
        event.preventDefault();
      };
      window.addEventListener(AGENT_DRAFT_SUGGESTION_EVENT, takeSuggestion);

      const outcome = await handleAgentUiAction(
        'apply_to_draft',
        { sourceAction: 'Rewrite', text: 'New copy' },
        deps,
      );
      window.removeEventListener(AGENT_DRAFT_SUGGESTION_EVENT, takeSuggestion);

      expect(outcome).toBe(true);
      expect(suggestions).toEqual([
        { mode, selectedText, sourceAction: 'Rewrite', text: 'New copy' },
      ]);
      expect(container.error).toBeNull();
    },
  );

  it('sends the command, tracks its run as pending and hands the stream to that run', async () => {
    const { container, deps } = openContainer();
    const payload = { approvalId: 'approval-1', sourceActionId: 'card-1' };

    expect(await handleAgentUiAction('confirm_mutation', payload, deps)).toBe(
      'pending',
    );

    expect(container.requests).toEqual([
      {
        action: 'confirm_mutation',
        options: { brandId: 'brand-1', expectedContextVersion: 3 },
        payload,
        threadId: 'thread-1',
      },
    ]);
    expect(container.stream).toEqual({
      options: { requireRunId: true },
      runId: 'exec-1',
      startedAt: null,
      threadId: 'thread-1',
    });
    expect(
      findUiActionState(uiActionStates(), 'confirm_mutation', payload),
    ).toMatchObject({
      action: 'confirm_mutation',
      runId: 'exec-1',
      sourceId: 'card-1',
      status: 'pending',
    });
    expect(container).toMatchObject({
      activeAction: null,
      error: null,
      runningDuringRequest: 'confirm_mutation',
    });
  });

  it('keeps a late answer with the thread it was sent from after the user left and came back', async () => {
    const { container, deps } = openContainer();
    const answer = container.answer;
    container.answer = async () => {
      useAgentChatStore.getState().setActiveThread('thread-2');
      useAgentChatStore.getState().setActiveThread('thread-1');
      return answer();
    };

    expect(
      await handleAgentUiAction(
        'confirm_mutation',
        { approvalId: 'approval-1', sourceActionId: 'card-1' },
        deps,
      ),
    ).toBe('pending');
    expect(container.stream).toMatchObject({
      runId: 'exec-1',
      threadId: 'thread-1',
    });
    expect(uiActionStates('thread-1')).toBeDefined();
    expect(uiActionStates('thread-2')).toBeUndefined();
  });

  it('releases the held events and reports a rejected request', async () => {
    const { container, deps } = openContainer();
    container.answer = async () => {
      throw new Error('Forbidden');
    };

    expect(
      await handleAgentUiAction('approve_plan', { planId: 'plan-1' }, deps),
    ).toBe(false);
    expect(container).toMatchObject({
      activeAction: null,
      error: 'Forbidden',
      stream: 'live',
    });
    expect(uiActionStates()).toBeUndefined();
  });

  it('does not write a rejection into a thread the user moved to', async () => {
    const { container, deps } = openContainer();
    container.answer = async () => {
      useAgentChatStore.getState().setActiveThread('thread-2');
      throw new Error('Forbidden');
    };

    await handleAgentUiAction('approve_plan', { planId: 'plan-1' }, deps);

    expect(container).toMatchObject({ error: null, stream: 'live' });
  });
});

describe('duplicate submissions while a run is pending', () => {
  beforeEach(() => {
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.setState({ activeThreadId: 'thread-1' });
  });

  it.each([
    [
      'a plan while a review of it is running',
      { action: 'revise_plan', sourceId: 'plan-1' },
      { action: 'approve_plan', payload: { planId: 'plan-1' } },
    ],
    [
      'a card action whose run is still pending',
      { action: 'confirm_generate_media', sourceId: 'proposal-1' },
      {
        action: 'confirm_generate_media',
        payload: { sourceActionId: 'proposal-1' },
      },
    ],
  ])('does not run %s again', async (_case, earlier, repeated) => {
    useAgentChatStore
      .getState()
      .trackUiActionRun('thread-1', { ...earlier, runId: 'exec-earlier' });
    const { container, deps } = openContainer();

    expect(
      await handleAgentUiAction(repeated.action, repeated.payload, deps),
    ).toBe('pending');
    expect(container).toMatchObject({ requests: [], stream: 'live' });
  });

  it('runs the action again once the earlier run settled', async () => {
    const payload = { sourceActionId: 'proposal-1' };
    useAgentChatStore.getState().trackUiActionRun('thread-1', {
      action: 'confirm_generate_media',
      runId: 'exec-earlier',
      sourceId: 'proposal-1',
    });
    useAgentChatStore
      .getState()
      .settleUiActionRun('thread-1', 'exec-earlier', { status: 'failed' });
    const { container, deps } = openContainer();

    expect(
      await handleAgentUiAction('confirm_generate_media', payload, deps),
    ).toBe('pending');
    expect(container.requests).toMatchObject([{ payload }]);
    expect(
      findUiActionState(uiActionStates(), 'confirm_generate_media', payload),
    ).toMatchObject({ runId: 'exec-1', status: 'pending' });
  });

  it('scopes a pending plan review to its plan', () => {
    useAgentChatStore.getState().trackUiActionRun('thread-1', {
      action: 'approve_plan',
      runId: 'exec-1',
      sourceId: 'plan-1',
    });
    const states = uiActionStates();

    expect(hasPendingPlanReview(states, 'plan-1')).toBe(true);
    expect(hasPendingPlanReview(states, 'plan-2')).toBe(false);
    expect(hasPendingPlanReview(uiActionStates('thread-2'), 'plan-1')).toBe(
      false,
    );
  });
});

describe('resolveReviewedPlan', () => {
  const plan: AgentProposedPlan = {
    awaitingApproval: true,
    content: 'Draft three posts',
    createdAt: '2026-12-21T09:00:00.000Z',
    id: 'plan-1',
    status: 'awaiting_approval',
    updatedAt: '2026-12-21T09:00:00.000Z',
  };

  function review(
    action: string,
    status: AgentThreadUiActionState['status'],
    sourceId = 'plan-1',
  ): Record<string, AgentThreadUiActionState> {
    return {
      [`${action}:${sourceId}`]: {
        action,
        sourceId,
        status,
        updatedAt: '2026-12-21T09:00:00.000Z',
      } as AgentThreadUiActionState,
    };
  }

  it('reads the plan as approved while its approval request is in flight', () => {
    expect(resolveReviewedPlan(plan, undefined, 'approve_plan')).toMatchObject({
      awaitingApproval: false,
      status: 'approved',
    });
  });

  it.each(['pending', 'completed'] as const)(
    'reads the plan as approved once its approval run is %s',
    (status) => {
      expect(
        resolveReviewedPlan(plan, review('approve_plan', status), null)?.status,
      ).toBe('approved');
    },
  );

  it('reads a plan sent back for changes as superseded', () => {
    expect(
      resolveReviewedPlan(plan, review('revise_plan', 'pending'), null),
    ).toMatchObject({ awaitingApproval: false, status: 'superseded' });
  });

  // A revision keeps the plan's id: once its run completes, the plan in hand
  // is the revision, and it awaits its own decision.
  it('offers the revised plan for review once its revision run completes', () => {
    expect(
      resolveReviewedPlan(plan, review('revise_plan', 'completed'), null),
    ).toBe(plan);
  });

  it.each(['failed', 'cancelled'] as const)(
    'offers the review again when the run %s',
    (status) => {
      expect(
        resolveReviewedPlan(plan, review('approve_plan', status), null),
      ).toBe(plan);
    },
  );

  it('ignores reviews of another plan', () => {
    expect(
      resolveReviewedPlan(
        plan,
        review('approve_plan', 'pending', 'plan-0'),
        null,
      ),
    ).toBe(plan);
  });

  it('leaves a plan that is not awaiting review as it is', () => {
    const approved: AgentProposedPlan = { ...plan, status: 'approved' };
    expect(
      resolveReviewedPlan(approved, review('revise_plan', 'pending'), null),
    ).toBe(approved);
  });
});
