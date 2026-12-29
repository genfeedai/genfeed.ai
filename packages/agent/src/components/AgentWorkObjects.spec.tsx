import { AgentWorkObjects } from '@genfeedai/agent/components/AgentWorkObjects';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { useAgentWorkObjectGateStore } from '@genfeedai/agent/stores/agent-work-object-gate.store';
import type {
  AgentWorkObject,
  AgentWorkObjectActionPayload,
  AgentWorkObjectCollection,
} from '@genfeedai/contracts/interfaces';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand${path}` }),
}));

const sources: AgentWorkObjectCollection = {
  workObjects: [],
  sessionAssets: [
    {
      ingredientId: 'source-1',
      kind: 'video',
      title: 'Interview source',
      duration: 42,
      url: 'https://media.example/source.mp4',
      href: '/library/assets?type=video&asset=source-1',
    },
  ],
};

interface WorkRequest {
  at: number;
  sessionId: string;
  signal: AbortSignal;
  threadId: string;
}

/** The API's work-object routes, with every read recorded as it arrives. */
function createApi(
  read: (threadId: string) => Promise<AgentWorkObjectCollection>,
  change?: (
    payload: AgentWorkObjectActionPayload,
  ) => Promise<AgentWorkObjectCollection>,
) {
  const requests: WorkRequest[] = [];
  const openedAt = Date.now();
  const api = {
    actOnWorkObject: (
      _threadId: string,
      _objectId: string,
      payload: AgentWorkObjectActionPayload,
    ) => change?.(payload),
    getWorkObjects: (
      threadId: string,
      sessionId: string,
      signal: AbortSignal,
    ) => {
      requests.push({ at: Date.now() - openedAt, sessionId, signal, threadId });
      return read(threadId);
    },
  } as unknown as AgentApiService;
  return { api, requests };
}

beforeEach(() => {
  useAgentChatStore.setState({
    activeThreadId: 'thread-1',
    messages: [],
    workEvents: [],
    threads: [],
  });
  useAgentWorkObjectGateStore.setState({ threads: {} });
  sessionStorage.clear();
});

describe('session work context', () => {
  it('links persisted sources directly to scoped Library, with human media context', async () => {
    const { api, requests } = createApi(async () => sources);
    render(<AgentWorkObjects apiService={api} />);
    const link = await screen.findByRole('link', {
      name: 'Interview source Video 42s',
    });
    expect(link).toHaveAttribute(
      'href',
      '/acme/brand/library/assets?type=video&asset=source-1',
    );
    const session = sessionStorage.getItem('agent-work-session:thread-1');
    expect(session).toBeTruthy();
    expect(requests).toMatchObject([
      { sessionId: session, threadId: 'thread-1' },
    ]);
  });

  it('rejects a late collection from the previous thread', async () => {
    let answerFirst: (value: AgentWorkObjectCollection) => void = () => {};
    const { api } = createApi((threadId) =>
      threadId === 'thread-1'
        ? new Promise((resolve) => {
            answerFirst = resolve;
          })
        : Promise.resolve({
            sessionAssets: [
              { ...sources.sessionAssets[0], title: 'Second thread source' },
            ],
            workObjects: [],
          }),
    );
    render(<AgentWorkObjects apiService={api} />);
    act(() => useAgentChatStore.setState({ activeThreadId: 'thread-2' }));
    await screen.findByRole('link', { name: /Second thread source/ });

    await act(async () => answerFirst(sources));

    expect(screen.queryByText(/Interview source/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Second thread source/ }),
    ).toBeInTheDocument();
  });

  it('keeps generate locked when loading failed and retries the current session', async () => {
    let isOffline = true;
    const { api, requests } = createApi(async () => {
      if (isOffline) throw new Error('offline');
      return sources;
    });
    render(<AgentWorkObjects apiService={api} />);
    const retry = await screen.findByRole('button', {
      name: 'Could not load your work. Retry',
    });
    expect(
      useAgentWorkObjectGateStore.getState().threads['thread-1'].blocked,
    ).toBe(true);

    isOffline = false;
    fireEvent.click(retry);

    await screen.findByRole('link', { name: /Interview source/ });
    expect(retry).not.toBeInTheDocument();
    expect(
      useAgentWorkObjectGateStore.getState().threads['thread-1'].blocked,
    ).toBe(false);
    expect(new Set(requests.map(({ sessionId }) => sessionId)).size).toBe(1);
  });
});

it('refetches after concurrent view and edit finish, ignoring stale poll and mutation responses', async () => {
  const first: AgentWorkObject = {
    id: 'first',
    kind: 'script',
    title: 'Brief',
    body: 'Brief text',
    rowCount: 0,
    revision: 1,
    viewedInSession: false,
    reviewStatus: 'pending',
    href: '/library?asset=first',
    reference: {
      kind: 'ingredient',
      serializer: 'ingredient',
      recordId: 'first',
      organizationId: 'org-1',
    },
  };
  const second: AgentWorkObject = {
    ...first,
    id: 'second',
    title: 'Script',
    body: 'Initial script',
  };
  const initial: AgentWorkObjectCollection = {
    sessionAssets: [],
    workObjects: [first, second],
  };
  const saved: AgentWorkObjectCollection = {
    sessionAssets: [],
    workObjects: [
      { ...first, viewedInSession: true },
      { ...second, body: 'Saved script', revision: 2 },
    ],
  };
  let answerView: (value: AgentWorkObjectCollection) => void = () => {};
  let answerEdit: (value: AgentWorkObjectCollection) => void = () => {};
  let stored = initial;
  const { api, requests } = createApi(
    async () => stored,
    ({ action }) =>
      new Promise((resolve) => {
        if (action === 'view') answerView = resolve;
        if (action === 'edit') answerEdit = resolve;
      }),
  );
  render(<AgentWorkObjects apiService={api} />);
  await screen.findByLabelText('Script');
  fireEvent.click(
    screen.getAllByRole('button', { name: 'I have viewed this draft' })[0],
  );
  fireEvent.change(screen.getByLabelText('Script'), {
    target: { value: 'Saved script' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await act(async () =>
    useAgentChatStore.setState({
      messages: [
        {
          id: 'new-message',
          threadId: 'thread-1',
          role: 'user',
          content: 'Follow-up',
          createdAt: '2026-09-08T12:00:00Z',
        },
      ],
    }),
  );
  // Nothing is read while a change is on its way: the answer would be stale.
  expect(requests).toHaveLength(1);
  stored = saved;
  await act(async () => answerEdit(saved));
  await act(async () => answerView(initial));

  await waitFor(() =>
    expect(
      screen.getAllByRole('button', { name: 'I have viewed this draft' }),
    ).toHaveLength(1),
  );
  expect(screen.getByLabelText('Script')).toHaveValue('Saved script');
});

describe('ask identity isolation', () => {
  it('does not clear the current question when an older answer resolves', () => {
    useAgentChatStore.getState().setPendingInputRequest({
      inputRequestId: 'new-ask',
      threadId: 'thread-1',
      prompt: 'New question',
      title: 'Choose',
    });
    useAgentChatStore.getState().clearPendingInputRequest('old-ask');
    expect(
      useAgentChatStore.getState().pendingInputRequest?.inputRequestId,
    ).toBe('new-ask');
    useAgentChatStore.getState().clearPendingInputRequest('new-ask');
    expect(useAgentChatStore.getState().pendingInputRequest).toBeNull();
  });
});

function reviewingCollection(): AgentWorkObjectCollection {
  return {
    sessionAssets: [],
    workObjects: [
      {
        id: 'review-1',
        kind: 'script',
        title: 'Draft',
        body: 'Text',
        rowCount: 0,
        revision: 1,
        viewedInSession: true,
        reviewStatus: 'reviewing',
        href: '/library?asset=review-1',
        reference: {
          kind: 'ingredient',
          serializer: 'ingredient',
          recordId: 'review-1',
          organizationId: 'org-1',
        },
      },
    ],
  };
}

describe('waiting for a review', () => {
  let isOffline = false;
  const read = async () => {
    if (isOffline) throw new Error('offline');
    return reviewingCollection();
  };
  const pass = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  beforeEach(() => {
    vi.useFakeTimers();
    isOffline = false;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks less and less often while the server is away, never gives up, and stops when closed', async () => {
    const { api, requests } = createApi(async () => {
      const answer = read();
      isOffline = true;
      return answer;
    });
    const view = render(<AgentWorkObjects apiService={api} />);
    await pass(0);

    await pass(105_000);
    expect(requests.map(({ at }) => at)).toEqual([
      0, 0, 3_000, 9_000, 21_000, 45_000, 75_000, 105_000,
    ]);

    view.unmount();
    expect(requests.at(-1)?.signal.aborted).toBe(true);
    await pass(60_000);
    expect(requests).toHaveLength(8);
  });

  it('asks at the normal pace again after an answer, and in another thread', async () => {
    const { api, requests } = createApi(read);
    render(<AgentWorkObjects apiService={api} />);
    await pass(0);
    isOffline = true;
    await pass(4_500);
    isOffline = false;
    await pass(6_000);
    await pass(1_500);
    // Every 1.5 s, then 3 s and 6 s after failures, then 1.5 s again.
    expect(requests.map(({ at }) => at)).toEqual([
      0, 0, 1_500, 4_500, 10_500, 12_000,
    ]);

    isOffline = true;
    await pass(1_500);
    isOffline = false;
    act(() => useAgentChatStore.setState({ activeThreadId: 'thread-2' }));
    await pass(1_500);
    expect(
      requests
        .filter(({ threadId }) => threadId === 'thread-2')
        .map(({ at }) => at),
    ).toEqual([13_500, 13_500, 15_000]);
  });
});
