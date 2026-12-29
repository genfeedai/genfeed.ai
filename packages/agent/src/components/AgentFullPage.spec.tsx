import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { AgentFullPage } from '@genfeedai/agent/components/AgentFullPage';
import type {
  AgentChatMessage,
  AgentThread,
  AgentThreadSnapshot,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { AgentApiRequestError } from '@genfeedai/agent/services/agent-api-error';
import {
  CONVERSATION_CACHE_FRESHNESS_MS,
  useAgentChatStore,
} from '@genfeedai/agent/stores/agent-chat.store';
import { conversationHydrationFlights } from '@genfeedai/agent/utils/conversation-hydration-flight';
import { THREAD_SWITCH_DEBOUNCE_MS } from '@genfeedai/agent/utils/plan-thread-switch-fetches';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const setup = vi.hoisted(() => ({ isIncomplete: false }));

// Vaul needs layout; a drawer here holds its content while it is open.
vi.mock('@ui/primitives', () => {
  const Pass = ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  );
  return {
    Drawer: ({ children, open }: { children?: ReactNode; open?: boolean }) =>
      open ? <div role="dialog">{children}</div> : null,
    DrawerContent: Pass,
    DrawerHeader: Pass,
    DrawerTitle: Pass,
  };
});

/** The conversation as the store holds it, with what the page handed it. */
vi.mock('@genfeedai/agent/components/AgentChatContainer', () => ({
  AgentChatContainer: (props: {
    emptyStateDescription?: string;
    emptyStateTitle?: string;
    isLoadingThread?: boolean;
    isReadOnly?: boolean;
    isWideLayout?: boolean;
    placeholder?: string;
    promptBarLayoutMode?: string;
    suggestedActions?: Array<{ label: string }>;
    workspacePlanningTaskId?: string | null;
  }) => {
    const error = useAgentChatStore((state) => state.error);
    const messages = useAgentChatStore((state) => state.messages);
    return (
      <section aria-busy={props.isLoadingThread} aria-label="Conversation">
        {error ? <p role="status">{error}</p> : null}
        <ol aria-label="Messages">
          {messages.map(({ content, id }) => (
            <li key={id}>{content}</li>
          ))}
        </ol>
        <h2>{props.emptyStateTitle}</h2>
        <p>{props.emptyStateDescription}</p>
        <input placeholder={props.placeholder} readOnly={props.isReadOnly} />
        <p>{`prompt bar: ${props.promptBarLayoutMode}`}</p>
        <p>{props.isWideLayout ? 'wide layout' : 'standard layout'}</p>
        <p>{`planning task: ${props.workspacePlanningTaskId ?? 'none'}`}</p>
        {props.suggestedActions?.map(({ label }) => (
          <button key={label} type="button">
            {label}
          </button>
        ))}
      </section>
    );
  },
}));
vi.mock('@genfeedai/agent/components/AgentOutputsPanel', () => ({
  AgentOutputsPanel: () => <p>Outputs of the thread</p>,
}));
vi.mock('@genfeedai/agent/components/AgentContextCoveragePanel', () => ({
  AgentContextCoveragePanel: (props: {
    brandId?: string;
    isActive?: boolean;
  }) => (
    <p>
      {`Coverage of ${props.brandId ?? 'the organization'}, ${props.isActive ? 'loading' : 'idle'}`}
    </p>
  ),
}));
vi.mock('@genfeedai/agent/components/AgentSidebarContent', () => ({
  AgentSidebarContent: () => <p>Thread list</p>,
}));
vi.mock('@genfeedai/agent/components/AgentSetupPanel', () => ({
  AgentSetupPanel: () => <p>Setup steps</p>,
}));
vi.mock('@genfeedai/agent/components/useAgentSetupStatus', () => ({
  useAgentSetupStatus: () => ({
    brand: undefined,
    connectedConnections: [],
    connectedPlatformsCount: 0,
    showSetupPanel: setup.isIncomplete,
  }),
}));

const LOAD_FAILED = 'Failed to load this thread. Refresh and try again.';
const AT = '2026-03-10T10:00:00.000Z';

type Read = 'messages' | 'snapshot' | 'thread';

const say = (
  threadId: string,
  content: string,
  overrides: Partial<AgentChatMessage> = {},
): AgentChatMessage =>
  ({
    content,
    createdAt: AT,
    id: `${threadId}: ${content}`,
    role: 'user',
    threadId,
    ...overrides,
  }) as AgentChatMessage;

const outputOf = (threadId: string) =>
  say(threadId, `Result of ${threadId}`, {
    metadata: {
      uiActions: [
        {
          id: `output-${threadId}`,
          images: ['https://cdn.test/output.png'],
          title: 'Generated outputs',
          type: 'content_preview_card',
        },
      ],
    },
    role: 'assistant',
  });

const snapshotOf = (
  threadId: string,
  overrides: Partial<AgentThreadSnapshot> = {},
) =>
  ({
    activeRun: null,
    lastAssistantMessage: null,
    lastSequence: 0,
    latestProposedPlan: null,
    latestUiBlocks: null,
    memorySummaryRefs: [],
    pendingApprovals: [],
    pendingInputRequests: [],
    profileSnapshot: null,
    sessionBinding: null,
    source: 'agent',
    threadId,
    threadStatus: AgentThreadStatus.ACTIVE,
    timeline: [],
    title: threadId,
    ...overrides,
  }) as AgentThreadSnapshot;

const refusal = (status: number) =>
  new AgentApiRequestError({
    message: `Request failed: ${status}`,
    source: 'api',
    status,
  });

/** The agent API: threads in memory, answering 404 for any other. */
function createServer() {
  const threads = new Map<
    string,
    {
      messages: AgentChatMessage[];
      snapshot: AgentThreadSnapshot;
      thread: AgentThread;
    }
  >();
  const server = {
    failures: {} as Partial<Record<Read, Error>>,
    /** A read named here waits for the promise before it is answered. */
    gates: {} as Partial<Record<Read, Promise<void>>>,
    /** Every read the server received, as `kind thread`. */
    reads: [] as string[],
    threads,
  };
  const answer = async <T,>(
    kind: Read,
    threadId: string,
    signal: AbortSignal | undefined,
    read: (stored: NonNullable<ReturnType<typeof threads.get>>) => T,
  ): Promise<T> => {
    server.reads.push(`${kind} ${threadId}`);
    await server.gates[kind];
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const failure = server.failures[kind];
    if (failure) throw failure;
    const stored = threads.get(threadId);
    if (!stored) throw refusal(404);
    return read(stored);
  };
  const service = {
    getCreditsInfo: async () => ({ balance: 50, modelCosts: {} }),
    getMessagesPage: (threadId: string, _page: object, signal?: AbortSignal) =>
      answer('messages', threadId, signal, ({ messages }) => ({
        hasMore: false,
        messages: [...messages],
        nextCursor: null,
      })),
    getThread: (threadId: string, signal?: AbortSignal) =>
      answer('thread', threadId, signal, ({ thread }) => thread),
    getThreadSnapshot: (threadId: string, signal?: AbortSignal) =>
      answer('snapshot', threadId, signal, ({ snapshot }) => snapshot),
  };

  return Object.assign(server, {
    /** Holds the reads of one kind until the returned call. */
    hold: (kind: Read) => {
      const { promise, resolve } = Promise.withResolvers<void>();
      server.gates[kind] = promise;
      return () => act(async () => resolve());
    },
    service: service as unknown as AgentApiService,
    store: (
      threadId: string,
      messages: AgentChatMessage[] = [say(threadId, `Hello ${threadId}`)],
      {
        snapshot,
        ...thread
      }: Partial<AgentThread> & {
        snapshot?: Partial<AgentThreadSnapshot>;
      } = {},
    ) =>
      threads.set(threadId, {
        messages,
        snapshot: snapshotOf(threadId, snapshot),
        thread: {
          createdAt: AT,
          id: threadId,
          status: AgentThreadStatus.ACTIVE,
          title: threadId,
          updatedAt: AT,
          ...thread,
        } as AgentThread,
      }),
  });
}

let server: ReturnType<typeof createServer>;

type PageProps = Omit<Parameters<typeof AgentFullPage>[0], 'apiService'>;
const page = (props: PageProps = {}) => (
  <AgentFullPage apiService={server.service} {...props} />
);
const conversation = () => screen.getByRole('region', { name: 'Conversation' });
const transcript = () =>
  within(screen.getByRole('list', { name: 'Messages' }))
    .queryAllByRole('listitem')
    .map(({ textContent }) => textContent);
const isLoaded = () =>
  waitFor(() => expect(conversation()).toHaveAttribute('aria-busy', 'false'));
const store = () => useAgentChatStore.getState();
const listedThread = (id: string) =>
  store().threads.find((thread) => thread.id === id);
/** Lets every answer that is under way arrive. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setImmediate(resolve));
  });

function Selection() {
  const sidebar = useContextSidebar();
  return (
    <output aria-label="Selection">
      {`${sidebar?.selection?.id ?? 'none'} (${sidebar?.isOpen ? 'open' : 'closed'})`}
    </output>
  );
}

describe('AgentFullPage', () => {
  beforeEach(() => {
    setup.isIncomplete = false;
    server = createServer();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    conversationHydrationFlights.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    conversationHydrationFlights.clear();
  });

  describe('opening a thread', () => {
    it('is busy until the messages arrive, then shows them', async () => {
      server.store('thread-1');
      const release = server.hold('messages');
      render(page({ threadId: 'thread-1' }));
      expect(conversation()).toHaveAttribute('aria-busy', 'true');
      expect(transcript()).toEqual([]);

      await release();

      await isLoaded();
      expect(transcript()).toEqual(['Hello thread-1']);
      expect(server.reads.sort()).toEqual([
        'messages thread-1',
        'snapshot thread-1',
        'thread thread-1',
      ]);
      expect(screen.queryByRole('status')).toBeNull();
    });

    it('shows the messages under React Strict Mode', async () => {
      server.store('thread-1');

      render(<StrictMode>{page({ threadId: 'thread-1' })}</StrictMode>);

      await waitFor(() => expect(transcript()).toEqual(['Hello thread-1']));
      await settle();
      expect(screen.queryByRole('status')).toBeNull();
    });

    it('shows why the last run failed and resumes from its last event', async () => {
      server.store('thread-1', [], {
        snapshot: {
          activeRun: { runId: 'run-failed', status: 'failed' },
          lastSequence: 7,
          timeline: [
            {
              createdAt: AT,
              detail: 'Provider authentication failed',
              id: 'failure-1',
              kind: 'error',
              label: 'Agent error',
              runId: 'run-failed',
              sequence: 7,
              status: 'failed',
            },
          ] as AgentThreadSnapshot['timeline'],
        },
      });

      render(page({ threadId: 'thread-1' }));

      expect(await screen.findByRole('status')).toHaveTextContent(
        'Provider authentication failed',
      );
      expect(store().threadEventSequenceById['thread-1']).toBe(7);
    });

    it('does not count opening an old thread as activity on it', async () => {
      const updatedAt = '2026-01-28T17:01:00.000Z';
      server.store('thread-1', [], { updatedAt });

      render(page({ threadId: 'thread-1' }));

      await waitFor(() =>
        expect(listedThread('thread-1')).toMatchObject({
          lastActivityAt: updatedAt,
          updatedAt,
        }),
      );
    });

    it.each([
      ['a thread already in the list', true],
      ['a thread not listed yet', false],
    ])('shows the stored runtime and model of %s', async (_, isListed) => {
      if (isListed) {
        store().upsertThread({
          contextVersion: 1,
          createdAt: AT,
          id: 'thread-1',
          status: AgentThreadStatus.ACTIVE,
          title: 'Listed chat',
          updatedAt: AT,
        });
      }
      server.store('thread-1', [], {
        requestedModel: 'opus',
        runtimeKey: 'local/claude-cli',
      });

      render(page({ threadId: 'thread-1' }));

      await waitFor(() =>
        expect(listedThread('thread-1')).toMatchObject({
          requestedModel: 'opus',
          runtimeKey: 'local/claude-cli',
        }),
      );
    });

    it('reads nothing for a stringified "undefined" thread id', async () => {
      render(page({ threadId: 'undefined' }));
      await settle();

      expect(server.reads).toEqual([]);
      expect(store().activeThreadId).toBeNull();
      expect(screen.getByText('Start a chat')).toBeInTheDocument();
    });

    it('uses a prefetch that is under way instead of reading twice (#2790)', async () => {
      server.store('thread-1');
      const { promise, resolve } =
        Promise.withResolvers<
          Awaited<
            ReturnType<Parameters<typeof conversationHydrationFlights.begin>[1]>
          >
        >();
      conversationHydrationFlights.begin('thread-1', () => promise);

      render(page({ threadId: 'thread-1' }));
      await settle();
      expect(conversation()).toHaveAttribute('aria-busy', 'true');

      resolve({
        page: {
          hasMore: false,
          messages: [say('thread-1', 'Prefetched')],
          nextCursor: null,
        },
        snapshot: snapshotOf('thread-1'),
      });
      await waitFor(() => expect(transcript()).toEqual(['Prefetched']));
      expect(server.reads).toEqual(['thread thread-1']);
    });
  });

  describe('switching threads', () => {
    /** Opens thread 1, then thread 2. */
    async function visitTwoThreads() {
      vi.useFakeTimers({ now: new Date(AT), toFake: ['Date'] });
      server.store('thread-1', undefined, {
        source: 'workspace-planning:task-42',
      });
      server.store('thread-2');
      const view = render(page({ threadId: 'thread-1' }));
      await waitFor(() => expect(listedThread('thread-1')).toBeDefined());
      expect(screen.getByText('planning task: task-42')).toBeInTheDocument();
      view.rerender(page({ threadId: 'thread-2' }));
      await waitFor(() => expect(transcript()).toEqual(['Hello thread-2']));
      await waitFor(() => expect(listedThread('thread-2')).toBeDefined());
      expect(screen.getByText('planning task: none')).toBeInTheDocument();
      server.reads.length = 0;
      return view;
    }
    const reply = say('thread-1', 'A reply', { role: 'assistant' });

    it('shows a thread left a moment ago at once and reads only its messages (#2790, #2799)', async () => {
      const view = await visitTwoThreads();
      server.threads.get('thread-1')?.messages.push(reply);

      view.rerender(page({ threadId: 'thread-1' }));
      expect(transcript()).toEqual(['Hello thread-1']);
      expect(conversation()).toHaveAttribute('aria-busy', 'false');
      expect(screen.getByText('planning task: task-42')).toBeInTheDocument();

      await waitFor(() =>
        expect(transcript()).toEqual(['Hello thread-1', 'A reply']),
      );
      expect(server.reads).toEqual(['messages thread-1']);
    });

    it('says so when those messages cannot be read (#2790)', async () => {
      const view = await visitTwoThreads();
      server.failures.messages = new Error('Messages down');

      view.rerender(page({ threadId: 'thread-1' }));

      expect(await screen.findByRole('status')).toHaveTextContent(LOAD_FAILED);
      expect(transcript()).toEqual(['Hello thread-1']);
    });

    it('reads everything again for a thread left some time ago', async () => {
      const view = await visitTwoThreads();
      vi.setSystemTime(Date.now() + CONVERSATION_CACHE_FRESHNESS_MS);

      view.rerender(page({ threadId: 'thread-1' }));
      expect(transcript()).toEqual(['Hello thread-1']);

      await waitFor(() =>
        expect([...server.reads].sort()).toEqual([
          'messages thread-1',
          'snapshot thread-1',
          'thread thread-1',
        ]),
      );
    });

    it('never reads a thread that was only passed on the way (#2790)', async () => {
      vi.useFakeTimers();
      for (const id of ['a', 'b', 'c']) server.store(`thread-${id}`);
      const view = render(page({ threadId: 'thread-a' }));
      await act(() => vi.advanceTimersByTimeAsync(0));

      view.rerender(page({ threadId: 'thread-b' }));
      view.rerender(page({ threadId: 'thread-c' }));
      await act(() => vi.advanceTimersByTimeAsync(THREAD_SWITCH_DEBOUNCE_MS));

      expect(transcript()).toEqual(['Hello thread-c']);
      expect(server.reads).toContain('messages thread-a');
      expect(server.reads.filter((read) => read.endsWith('-b'))).toEqual([]);
    });
  });

  describe('when a thread cannot be read', () => {
    it('says that an unknown chat does not exist and offers a new one', async () => {
      render(
        page({
          newChatHref: '/test-org/~/agent/new',
          threadId: 'does-not-exist',
        }),
      );

      const notFound = await screen.findByTestId('agent-thread-not-found');
      expect(within(notFound).getByText('Chat not found')).toBeInTheDocument();
      expect(
        within(notFound).getByText("This chat doesn't exist or was deleted."),
      ).toBeInTheDocument();
      expect(
        within(notFound).getByRole('link', { name: 'Start a new chat' }),
      ).toHaveAttribute('href', '/test-org/~/agent/new');
      expect(screen.queryByRole('region', { name: 'Conversation' })).toBeNull();
      await settle();
      expect(store().error).toBeNull();
    });

    it.each([
      [400, 404, 'Chat not found'],
      [404, 404, 'Chat not found'],
      [404, 401, 'Authentication required. Refresh the page or sign in again.'],
      [404, 403, LOAD_FAILED],
      [404, 500, LOAD_FAILED],
    ])(
      'a snapshot refused with %i waits for the thread read (%i) to say: %3$s',
      async (snapshotStatus, threadStatus, message) => {
        server.store('thread-1');
        server.failures = {
          snapshot: refusal(snapshotStatus),
          thread: refusal(threadStatus),
        };
        const release = server.hold('thread');
        render(page({ threadId: 'thread-1' }));
        await settle();
        expect(store().error).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();

        await release();

        const isGone = threadStatus === 404;
        expect(
          await screen.findByRole(isGone ? 'alert' : 'status'),
        ).toHaveTextContent(message);
        expect(screen.queryAllByRole('alert')).toHaveLength(isGone ? 1 : 0);
        expect(store().error).toBe(isGone ? null : message);
      },
    );

    it.each<[Read]>([['snapshot'], ['messages'], ['thread']])(
      'says that loading failed when only the %s read fails',
      async (kind) => {
        server.store('thread-1');
        server.failures[kind] = refusal(500);

        render(page({ threadId: 'thread-1' }));

        expect(await screen.findByRole('status')).toHaveTextContent(
          LOAD_FAILED,
        );
        expect(screen.queryByRole('alert')).toBeNull();
      },
    );
  });

  describe('a conversation that is already on screen', () => {
    it('stays visible while it is read again', async () => {
      server.store('thread-1', [say('thread-1', 'Stored since')]);
      useAgentChatStore.setState({
        activeThreadId: 'thread-1',
        messages: [say('thread-1', 'On screen')],
      });
      const release = server.hold('messages');

      render(page({ threadId: 'thread-1' }));
      await settle();
      expect(transcript()).toEqual(['On screen']);
      expect(conversation()).toHaveAttribute('aria-busy', 'false');

      await release();
      await waitFor(() => expect(transcript()).toEqual(['Stored since']));
    });

    it('keeps a message the member just sent without reading the thread again', async () => {
      server.store('thread-1');
      const view = render(page({ threadId: 'thread-1' }));
      await waitFor(() => expect(listedThread('thread-1')).toBeDefined());
      const reads = [...server.reads];

      act(() =>
        useAgentChatStore.setState(({ messages }) => ({
          messages: [...messages, say('thread-1', 'try again')],
        })),
      );
      view.rerender(page({ threadId: 'thread-1' }));
      await settle();

      expect(transcript()).toEqual(['Hello thread-1', 'try again']);
      expect(server.reads).toEqual(reads);
    });

    it('is not replaced while its first reply streams and the address catches up', async () => {
      // First prompt on /agent/new: the store already streams thread-1 when
      // the route lands on it. A page read now predates the assistant's turn.
      server.store('thread-1', [], { systemPrompt: 'Be brief' });
      useAgentChatStore.setState((state) => ({
        activeThreadId: 'thread-1',
        messages: [say('thread-1', 'Make me a hero image')],
        stream: { ...state.stream, isStreaming: true },
      }));

      render(page({ threadId: 'thread-1' }));
      await waitFor(() =>
        expect(store().threadPrompts['thread-1']).toBe('Be brief'),
      );
      await settle();

      expect(transcript()).toEqual(['Make me a hero image']);
      expect(store().stream.isStreaming).toBe(true);
      expect(server.reads).toEqual(['thread thread-1']);
    });

    it('is not cleared again on /agent/new before the address catches up', async () => {
      useAgentChatStore.setState({
        activeThreadId: 'thread-0',
        messages: [say('thread-0', 'Previous chat')],
      });
      const view = render(page());
      expect(transcript()).toEqual([]);

      act(() =>
        useAgentChatStore.setState({
          activeThreadId: 'thread-1',
          messages: [say('thread-1', 'First prompt')],
        }),
      );
      view.rerender(page());
      await settle();

      expect(transcript()).toEqual(['First prompt']);
      expect(store().activeThreadId).toBe('thread-1');
    });
  });

  describe('around the conversation', () => {
    it('invites to chat when the conversation is empty', async () => {
      render(page());
      await settle();

      expect(screen.getByText('Start a chat')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Plan content, review drafts, or decide what to do next.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByPlaceholderText(
          'Ask for help with content, review, or planning…',
        ),
      ).toBeInTheDocument();
      expect(screen.getByText('prompt bar: surface-fixed')).toBeInTheDocument();
      expect(screen.getByText('wide layout')).toBeInTheDocument();
    });

    it("suggests what the last reply suggests instead of the page's own actions", async () => {
      const action = (label: string) => ({
        id: label,
        label,
        prompt: label,
      });
      useAgentChatStore.setState({
        pageContext: {
          route: '/agent',
          suggestedActions: [action('Static action')],
        },
      });
      server.store('thread-1', [
        say('thread-1', 'Image generated and ready.', {
          metadata: { suggestedActions: [action('Make variations')] },
          role: 'assistant',
        }),
      ]);

      render(page({ threadId: 'thread-1' }));
      expect(
        screen.getByRole('button', { name: 'Static action' }),
      ).toBeInTheDocument();

      expect(
        await screen.findByRole('button', { name: 'Make variations' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Static action' }),
      ).toBeNull();
    });

    it('offers the thread list beside the chat, and in a drawer on a phone', async () => {
      const user = userEvent.setup();
      render(page());
      expect(screen.getAllByText('Thread list')).toHaveLength(1);

      await user.click(screen.getByRole('button', { name: 'Threads' }));

      expect(
        within(screen.getByRole('dialog')).getByText('Thread list'),
      ).toBeInTheDocument();
    });

    it('leaves the thread list to the shell when it has one', async () => {
      render(page({ showThreadSidebar: false }));
      await settle();

      expect(screen.queryByText('Thread list')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Threads' })).toBeNull();
    });

    it('offers outputs only for a thread that has some', async () => {
      const user = userEvent.setup();
      server.store('thread-1', [outputOf('thread-1')]);
      render(page({ threadId: 'thread-1' }));
      expect(screen.queryByRole('button', { name: 'Outputs' })).toBeNull();

      await user.click(await screen.findByRole('button', { name: 'Outputs' }));

      expect(
        within(screen.getByRole('dialog')).getByText('Outputs of the thread'),
      ).toBeInTheDocument();
      expect(screen.getByText('wide layout')).toBeInTheDocument();
    });

    it('offers the setup steps until setup is complete, in a drawer only', async () => {
      const user = userEvent.setup();
      setup.isIncomplete = true;
      const view = render(page());
      expect(screen.queryByText('Setup steps')).toBeNull();
      expect(screen.getByText('wide layout')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Setup' }));
      expect(screen.getByText('Setup steps')).toBeInTheDocument();

      setup.isIncomplete = false;
      view.rerender(page());
      expect(screen.queryByText('Setup steps')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Setup' })).toBeNull();
    });
  });

  describe('the context sidebar of the shell', () => {
    const shell = (props: PageProps | null) => (
      <ContextSidebarProvider>
        <Selection />
        <ContextSidebarOutlet testId="sidebar" />
        {props ? page(props) : null}
      </ContextSidebarProvider>
    );
    const showsSelection = (id: string) =>
      waitFor(() =>
        expect(
          screen.getByRole('status', { name: 'Selection' }),
        ).toHaveTextContent(id),
      );
    const sidebar = () => within(screen.getByTestId('sidebar'));

    it('opens by itself with the outputs, and the coverage beside them', async () => {
      server.store('thread-1', [outputOf('thread-1')]);

      render(shell({ threadId: 'thread-1' }));

      await showsSelection('thread-context:thread-1:outputs (open)');
      expect(sidebar().getByText('Outputs of the thread')).toBeInTheDocument();
      expect(sidebar().getByText(/^Coverage of/)).toBeInTheDocument();
    });

    it('follows the thread on screen and lets go when the chat closes', async () => {
      server.store('thread-1', [outputOf('thread-1')]);
      server.store('thread-2', [outputOf('thread-2')]);
      server.store('thread-3');
      const view = render(shell({ threadId: 'thread-1' }));
      await showsSelection('thread-context:thread-1:outputs');

      view.rerender(shell({ threadId: 'thread-2' }));
      await showsSelection('thread-context:thread-2:outputs');

      view.rerender(shell({ threadId: 'thread-3' }));
      await showsSelection('thread-context:thread-3:coverage');
      expect(sidebar().getByText(/^Coverage of/)).toBeInTheDocument();
      expect(sidebar().queryByText('Outputs of the thread')).toBeNull();

      view.rerender(shell(null));
      await showsSelection('none');
    });

    it("stays closed without outputs and does not load the brand's coverage", async () => {
      setup.isIncomplete = true;
      server.store('thread-1', undefined, { brandId: 'brand-9' });

      render(shell({ threadId: 'thread-1' }));

      expect(
        await screen.findByText('Coverage of brand-9, idle'),
      ).toBeInTheDocument();
      await showsSelection('thread-context:thread-1:coverage (closed)');
    });
  });
});
