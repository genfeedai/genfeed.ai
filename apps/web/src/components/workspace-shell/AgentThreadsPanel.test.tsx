import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { type AgentThread, useAgentChatStore } from '@genfeedai/agent';
import { resetDesktopLocalToolsCache } from '@genfeedai/agent/hooks/use-desktop-local-tools';
import type {
  AgentChatMessage,
  AgentProposedPlan,
} from '@genfeedai/agent/models/agent-chat.model';
import { AgentThreadKind, AgentThreadStatus } from '@genfeedai/contracts';
import type { IDesktopCliAgentTurnEvent } from '@genfeedai/contracts/desktop';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentThreadsPanel from './AgentThreadsPanel';

// The real composer is a rich-text editor jsdom cannot type into (its own spec
// covers it). This stand-in keeps its contract: send, clear on success, keep
// the draft when the send rejects.
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/~/agent',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@genfeedai/agent/components/AgentMediaArtifactPreview', () => ({
  AgentMediaArtifactPreview: ({ assets }: { assets: { url: string }[] }) => (
    <div>
      {assets.map((asset) => (
        <span data-testid="media-preview-asset" key={asset.url}>
          {asset.url}
        </span>
      ))}
    </div>
  ),
}));

vi.mock('@genfeedai/agent/components/AgentChatInput', async () => {
  const { useState } = await import('react');
  const { Button } = await import('@ui/primitives/button');
  const { Textarea } = await import('@ui/primitives/textarea');
  return {
    AgentChatInput: ({
      disabled,
      onSend,
    }: {
      disabled?: boolean;
      onSend: (content: string) => Promise<boolean | undefined>;
    }) => {
      const [draft, setDraft] = useState('');
      return (
        <div>
          <Textarea
            aria-label="Message"
            isDisabled={disabled}
            onChange={(event) => setDraft(event.target.value)}
            value={draft}
          />
          <Button
            ariaLabel="Send message"
            onClick={async () => {
              try {
                await onSend(draft);
                setDraft('');
              } catch {
                // The draft stays.
              }
            }}
          />
        </div>
      );
    },
  };
});

// The roster needs a signed-in session and a query client; its own spec covers
// it. These threads are all the viewer's own, so no one needs naming.
vi.mock('@/components/workspace-shell/use-agent-thread-members', () => ({
  useAgentThreadMembers: () => ({
    isLoading: false,
    members: [],
    membersById: new Map(),
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );
  return { useLocale: () => 'en-US', useTranslations: translateFromCatalog };
});

function makeThread(
  id: string,
  title: string,
  overrides: Partial<AgentThread> = {},
): AgentThread {
  return {
    contextVersion: 3,
    createdAt: '2026-10-29T08:00:00Z',
    id,
    status: AgentThreadStatus.ACTIVE,
    title,
    updatedAt: '2026-10-29T08:00:00Z',
    ...overrides,
  };
}

const threads: AgentThread[] = [
  makeThread('master-1', 'Master', { kind: AgentThreadKind.MASTER }),
  makeThread('needs', 'Pick a hook', { pendingInputCount: 1 }),
  makeThread('running', 'Cut the trailer', { runStatus: 'running' }),
  makeThread('ready', 'Spring captions', {
    attentionState: 'updated',
    brandId: 'brand-a',
    brandLabel: 'Moonrise',
  }),
  makeThread('child', 'Trailer cut', {
    lastGeneratedAssetUrl: 'https://cdn.example.com/trailer.mp4',
    parentThreadId: 'master-1',
    runStatus: 'running',
  }),
  makeThread('done', 'Shipped reel', {
    status: AgentThreadStatus.ARCHIVED,
  }),
  makeThread('old', 'Old idea', {
    brandId: 'brand-b',
    brandLabel: 'Second',
    lastAssistantPreview: 'Parked last week',
  }),
];

const message: AgentChatMessage = {
  content: 'Here are three captions.',
  createdAt: '2026-10-29T08:01:00Z',
  id: 'message-1',
  role: 'assistant',
  threadId: 'ready',
};

const getMessages = vi.fn(async (): Promise<AgentChatMessage[]> => [message]);
const chatStream = vi.fn(async () => ({
  brandId: null,
  clientRequestId: 'req-1',
  contextId: 'context-1',
  contextVersion: 4,
  executionId: 'execution-1',
  queuedAt: '2026-10-29T08:02:00Z',
  status: 'queued' as const,
  threadId: 'ready',
}));
const respondToUiAction = vi.fn(async () => ({
  executionId: 'execution-2',
  status: 'queued' as const,
  threadId: 'needs',
}));
const apiService = {
  acceptAgentTransfer: vi.fn(),
  chatStream,
  createAgentHandoff: vi.fn(),
  createThreadShare: vi.fn(),
  declineAgentTransfer: vi.fn(),
  deleteThreadShare: vi.fn(),
  getMessages,
  getThreadShares: vi.fn(async () => []),
  respondToUiAction,
};
const getThreadHref = (threadId: string) => `/acme/~/agent/${threadId}`;

const plan: AgentProposedPlan = {
  content: 'Price ten posts and two videos, then reply with a total.',
  createdAt: '2026-10-29T08:01:00Z',
  id: 'plan-1',
  status: 'awaiting_approval',
  updatedAt: '2026-10-29T08:01:00Z',
};
const planMessage: AgentChatMessage = {
  content: 'I drafted a plan and paused for your approval.',
  createdAt: '2026-10-29T08:01:00Z',
  id: 'message-plan',
  metadata: { proposedPlan: plan },
  role: 'assistant',
  threadId: 'needs',
};

function renderPanel(
  props: Partial<Parameters<typeof AgentThreadsPanel>[0]> = {},
) {
  return render(
    <AgentThreadsPanel
      apiService={apiService}
      getThreadHref={getThreadHref}
      threads={threads}
      {...props}
    />,
    { wrapper: queryClientWrapper(createTestQueryClient()) },
  );
}

const section = (name: string) =>
  screen.getByRole('button', { name: new RegExp(`^${name}`) });

describe('AgentThreadsPanel', () => {
  beforeEach(() => {
    useAgentChatStore.setState({ snoozedThreadIds: new Set<string>() });
    getMessages.mockClear();
    chatStream.mockClear();
    respondToUiAction.mockClear();
  });

  it('shows what needs the operator, what runs and what is ready, and never the master', () => {
    renderPanel();

    expect(screen.queryByText('Master')).toBeNull();
    expect(section('Needs you')).toHaveAttribute('aria-expanded', 'true');
    expect(section('Working')).toHaveAttribute('aria-expanded', 'true');
    expect(section('Ready for review')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('link', { name: /Pick a hook/ })).toBeVisible();
    expect(
      screen.getByRole('img', { name: 'Needs input' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Cut the trailer/ })).toBeVisible();
    expect(screen.getByRole('link', { name: /Spring captions/ })).toBeVisible();
  });

  it('folds idle, snoozed and resolved threads apart at the bottom, closed, each with its count', () => {
    useAgentChatStore.getState().setThreadSnoozed('running', true);
    renderPanel();

    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual([
      'Needs you· 1',
      'Working· 1',
      'Ready for review· 1',
      'Earlier· 1',
      'Snoozed· 1',
      'Resolved· 1',
    ]);
    for (const name of ['Earlier', 'Snoozed', 'Resolved']) {
      expect(section(name)).toHaveAttribute('aria-expanded', 'false');
    }
    expect(screen.queryByRole('link', { name: /Old idea/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Shipped reel/ })).toBeNull();
  });

  it('opens one fold without the others', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(section('Earlier'));
    expect(screen.getByRole('link', { name: /Old idea/ })).toBeVisible();
    expect(screen.queryByRole('link', { name: /Shipped reel/ })).toBeNull();

    await user.click(section('Resolved'));
    expect(screen.getByRole('link', { name: /Shipped reel/ })).toBeVisible();
    expect(screen.getByRole('img', { name: 'Resolved' })).toBeInTheDocument();
  });

  it('starts a new thread from the top of the list, also while selecting', async () => {
    const onNewThread = vi.fn();
    const user = userEvent.setup();
    renderPanel({ onNewThread });

    await user.click(screen.getByRole('button', { name: 'New thread' }));
    await user.click(
      screen.getByRole('checkbox', { name: 'Select Pick a hook' }),
    );
    await user.click(screen.getByRole('button', { name: 'New thread' }));

    expect(onNewThread).toHaveBeenCalledTimes(2);
  });

  it('keeps the New thread button when the list is empty', () => {
    renderPanel({ onNewThread: vi.fn(), threads: [] });

    expect(screen.getByRole('button', { name: 'New thread' })).toBeVisible();
  });

  it('says nothing needs the operator when only older threads are left', () => {
    renderPanel({
      threads: [makeThread('old', 'Old idea', { runStatus: 'completed' })],
    });

    expect(screen.getByText('Nothing needs you.')).toBeVisible();
    expect(section('Earlier')).toHaveTextContent('Earlier· 1');
  });

  it('has no brand filter of its own and lists only the topbar brand', async () => {
    const user = userEvent.setup();
    renderPanel({ brandId: 'brand-a' });

    expect(screen.queryByLabelText('Filter by brand')).toBeNull();
    expect(screen.getByRole('link', { name: /Spring captions/ })).toBeVisible();
    expect(screen.queryByText('Pick a hook')).toBeNull();
    await user.type(screen.getByLabelText('Search threads'), 'old');
    expect(screen.getByText('No threads match.')).toBeVisible();
  });

  it('names the brand on each row when every brand is listed', () => {
    renderPanel();

    expect(
      within(screen.getByRole('link', { name: /Spring captions/ })).getByText(
        'Moonrise',
      ),
    ).toBeVisible();
  });

  it('unfolds every group a search reaches, and folds Resolved again once cleared', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.type(screen.getByLabelText('Search threads'), 'shipped');
    expect(screen.getByRole('link', { name: /Shipped reel/ })).toBeVisible();
    expect(screen.queryByRole('link', { name: /Cut the trailer/ })).toBeNull();

    await user.clear(screen.getByLabelText('Search threads'));
    expect(section('Resolved')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: /Shipped reel/ })).toBeNull();
  });

  it('says so when nothing matches', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.type(screen.getByLabelText('Search threads'), 'zzz');

    expect(screen.getByText('No threads match.')).toBeVisible();
  });

  it('links each row to its thread and opens it in place on a plain click', async () => {
    const onOpenThreadChange = vi.fn();
    const user = userEvent.setup();
    renderPanel({ onOpenThreadChange });

    const row = screen.getByRole('link', { name: /Spring captions/ });
    expect(row).toHaveAttribute('href', '/acme/~/agent/ready');
    await user.click(row);

    expect(await screen.findByText('Here are three captions.')).toBeVisible();
    expect(onOpenThreadChange).toHaveBeenCalledWith('ready');
  });

  it('opens a light view with the last messages and steers the thread', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('link', { name: /Spring captions/ }));

    expect(await screen.findByText('Here are three captions.')).toBeVisible();
    await user.type(
      await screen.findByLabelText('Message'),
      'Make them shorter',
    );
    await user.click(screen.getByLabelText('Send message'));

    await waitFor(() =>
      expect(chatStream).toHaveBeenCalledWith(
        expect.objectContaining({
          content: 'Make them shorter',
          expectedContextVersion: 3,
          threadId: 'ready',
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Message')).toHaveValue(''),
    );
  });

  it('keeps the words and reports a steer that failed', async () => {
    chatStream.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('link', { name: /Spring captions/ }));
    await user.type(await screen.findByLabelText('Message'), 'Shorter');
    await user.click(screen.getByLabelText('Send message'));

    expect(await screen.findByText('Could not send. Try again.')).toBeVisible();
    expect(screen.getByLabelText('Message')).toHaveValue('Shorter');
  });

  it('goes back to the list', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('link', { name: /Spring captions/ }));
    await user.click(await screen.findByRole('button', { name: 'Threads' }));

    expect(screen.getByLabelText('Search threads')).toBeVisible();
  });

  it('shows a thread status and what it produced', async () => {
    const user = userEvent.setup();
    getMessages.mockResolvedValueOnce([
      {
        ...message,
        metadata: {
          contentType: 'image',
          mediaUrl: 'https://cdn.example.com/frame.png',
        },
        threadId: 'child',
      },
    ]);
    renderPanel();

    await user.click(screen.getByRole('link', { name: /Trailer cut/ }));

    expect(await screen.findByTestId('agent-thread-status')).toHaveTextContent(
      'Running',
    );
    const galleryButton = await screen.findByTestId(
      'agent-thread-gallery-button',
    );
    expect(galleryButton).toHaveTextContent('2');
    expect(screen.queryByRole('list', { name: 'Outputs' })).toBeNull();

    await user.click(galleryButton);

    const gallery = await screen.findByTestId('agent-thread-gallery');
    expect(within(gallery).getByText('2 outputs')).toBeVisible();
    expect(within(gallery).getAllByTestId('media-preview-asset')).toHaveLength(
      2,
    );
  });

  it('shows no gallery button for a thread with nothing generated', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('link', { name: /Spring captions/ }));
    await screen.findByTestId('agent-thread-status');

    expect(screen.queryByTestId('agent-thread-gallery-button')).toBeNull();
  });

  it('opens the thread a chip asked for', () => {
    renderPanel({ openThreadId: 'ready' });

    expect(
      screen.getByRole('heading', { name: 'Spring captions' }),
    ).toBeVisible();
  });

  describe('approving a plan from the queue', () => {
    it('approves the plan a waiting thread proposed, in that thread', async () => {
      getMessages.mockResolvedValueOnce([planMessage]);
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByRole('link', { name: /Pick a hook/ }));
      const decision = await screen.findByRole('group', {
        name: 'Plan decision',
      });
      expect(
        screen.getByText(
          'Price ten posts and two videos, then reply with a total.',
        ),
      ).toBeVisible();
      await user.click(
        within(decision).getByRole('button', { name: 'Approve' }),
      );

      await waitFor(() =>
        expect(
          screen.queryByRole('group', { name: 'Plan decision' }),
        ).toBeNull(),
      );
      expect(respondToUiAction).toHaveBeenCalledWith(
        'needs',
        'approve_plan',
        { planId: 'plan-1' },
        undefined,
        { brandId: null, expectedContextVersion: 3 },
      );
    });

    it('reads Approved at once, before the run records the approval', async () => {
      getMessages
        .mockResolvedValueOnce([planMessage])
        .mockResolvedValueOnce([planMessage]);
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByRole('link', { name: /Pick a hook/ }));
      const decision = await screen.findByRole('group', {
        name: 'Plan decision',
      });
      await user.click(
        within(decision).getByRole('button', { name: 'Approve' }),
      );

      const plan = await screen.findByRole('region', { name: 'Plan' });
      await waitFor(() =>
        expect(within(plan).getByText('Approved')).toBeVisible(),
      );
      expect(within(plan).queryByText('Awaiting review')).toBeNull();
    });

    it('docks the waiting plan on the prompt bar, then returns it to the transcript once approved', async () => {
      getMessages
        .mockResolvedValueOnce([planMessage])
        .mockResolvedValueOnce([planMessage]);
      const user = userEvent.setup();
      renderPanel({ openThreadId: 'needs' });

      const dock = await screen.findByTestId('agent-plan-dock');
      expect(dock).toContainElement(screen.getByTestId('agent-plan-card'));
      const composer = dock.closest('[data-composer-stack]');
      expect(composer).toContainElement(screen.getByLabelText('Message'));

      await user.click(within(dock).getByRole('button', { name: 'Approve' }));

      await waitFor(() =>
        expect(screen.queryByTestId('agent-plan-dock')).toBeNull(),
      );
      expect(screen.getByTestId('agent-plan-card')).toHaveAttribute(
        'data-placement',
        'thread',
      );
    });

    it('sends a plan back with the changes asked for', async () => {
      getMessages.mockResolvedValueOnce([planMessage]);
      const user = userEvent.setup();
      renderPanel({ openThreadId: 'needs' });

      await user.click(
        await screen.findByRole('button', { name: 'Request changes' }),
      );
      await user.type(
        screen.getByLabelText('Describe what to change in the plan'),
        'Only five posts',
      );
      await user.click(screen.getByRole('button', { name: 'Send changes' }));

      await waitFor(() =>
        expect(respondToUiAction).toHaveBeenCalledWith(
          'needs',
          'revise_plan',
          { planId: 'plan-1', revisionNote: 'Only five posts' },
          undefined,
          { brandId: null, expectedContextVersion: 3 },
        ),
      );
    });

    it('keeps the decision open and says so when it could not be sent', async () => {
      getMessages.mockResolvedValueOnce([planMessage]);
      respondToUiAction.mockRejectedValueOnce(new Error('offline'));
      const user = userEvent.setup();
      renderPanel({ openThreadId: 'needs' });

      await user.click(await screen.findByRole('button', { name: 'Approve' }));

      const notice = await screen.findByText(
        'Could not send your decision. Try again.',
      );
      expect(notice).toBeVisible();
      expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
      // The plan tucks under the prompt, so the notice reads above it.
      expect(
        notice.compareDocumentPosition(screen.getByTestId('agent-plan-dock')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('offers no decision on a resolved thread', async () => {
      getMessages.mockResolvedValueOnce([{ ...planMessage, threadId: 'done' }]);
      renderPanel({ openThreadId: 'done' });

      expect(await screen.findByTestId('agent-plan-card')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    });
  });

  describe('resolving threads', () => {
    it('resolves an active thread and reopens a resolved one from its row menu', async () => {
      const onResolveThread = vi.fn();
      const onReopenThread = vi.fn();
      const user = userEvent.setup();
      renderPanel({ onReopenThread, onResolveThread });

      await user.click(
        screen.getByRole('button', { name: 'Actions for Cut the trailer' }),
      );
      await user.click(
        await screen.findByRole('menuitem', { name: 'Resolve' }),
      );
      await user.click(section('Resolved'));
      await user.click(
        screen.getByRole('button', { name: 'Actions for Shipped reel' }),
      );
      await user.click(await screen.findByRole('menuitem', { name: 'Reopen' }));

      expect(onResolveThread).toHaveBeenCalledWith('running');
      expect(onReopenThread).toHaveBeenCalledWith('done');
    });

    it('returns a background generation to review after the panel remounts', async () => {
      const user = userEvent.setup();
      const store = useAgentChatStore.getState();
      store.setThreads([
        makeThread('video', 'Video take', { runStatus: 'completed' }),
      ]);
      store.trackUiActionRun('video', {
        action: 'confirm_generate_media',
        runId: 'take',
        sourceId: 'card',
      });
      const panel = renderPanel({
        threads: useAgentChatStore.getState().threads,
      });
      await user.click(
        screen.getByRole('button', { name: 'Actions for Video take' }),
      );
      await user.click(
        await screen.findByRole('menuitem', { name: 'Wait for generation' }),
      );
      expect(section('Snoozed')).toHaveTextContent('Snoozed· 1');
      panel.unmount();
      act(() =>
        store.settleUiActionRun('video', 'take', { status: 'completed' }),
      );
      renderPanel({ threads: useAgentChatStore.getState().threads });
      expect(
        within(
          screen.getByTestId('agent-threads-panel-group-readyForReview'),
        ).getByText('Video take'),
      ).toBeVisible();
      expect(screen.queryByText('Snoozed')).toBeNull();
    });

    it('snoozes a working row, finds it by search and lets the operator restore it', async () => {
      const user = userEvent.setup();
      renderPanel();
      expect(
        screen.queryByRole('button', { name: 'Actions for Pick a hook' }),
      ).toBeNull();
      const menu = () =>
        screen.getByRole('button', { name: 'Actions for Cut the trailer' });
      await user.click(menu());
      await user.click(
        await screen.findByRole('menuitem', { name: 'Wait for generation' }),
      );
      expect(section('Snoozed')).toHaveAttribute('aria-expanded', 'false');
      expect(
        screen.queryByRole('link', { name: /Cut the trailer/ }),
      ).toBeNull();
      expect(screen.getByText('Trailer cut')).toBeVisible();
      await user.type(
        screen.getByLabelText('Search threads'),
        'Cut the trailer',
      );
      expect(section('Snoozed')).toHaveAttribute('aria-expanded', 'true');
      await user.click(menu());
      await user.click(
        await screen.findByRole('menuitem', { name: 'Unsnooze' }),
      );
      expect(screen.queryByText('Snoozed')).toBeNull();
      expect(
        within(
          screen.getByTestId('agent-threads-panel-group-working'),
        ).getByText('Cut the trailer'),
      ).toBeVisible();
    });

    it('lists resolved threads the store never loaded', async () => {
      const user = userEvent.setup();
      renderPanel({
        resolvedThreads: [
          makeThread('loaded-later', 'Old launch', {
            status: AgentThreadStatus.ARCHIVED,
          }),
        ],
      });

      await user.click(section('Resolved'));

      expect(screen.getByRole('link', { name: /Old launch/ })).toBeVisible();
    });

    it('offers Load more at the foot of the open Resolved group', async () => {
      const onLoadMoreResolved = vi.fn();
      const user = userEvent.setup();
      renderPanel({ hasMoreResolved: true, onLoadMoreResolved });
      expect(section('Resolved')).toHaveTextContent('Resolved· 1+');
      expect(
        screen.queryByRole('button', { name: 'Load more resolved' }),
      ).toBeNull();

      await user.click(section('Resolved'));
      await user.click(
        screen.getByRole('button', { name: 'Load more resolved' }),
      );

      expect(onLoadMoreResolved).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['every resolved thread is loaded', { hasMoreResolved: false }],
      ['the surface cannot page', { hasMoreResolved: true }],
    ])('offers no Load more when %s', async (_label, props) => {
      const user = userEvent.setup();
      renderPanel(props);

      await user.click(section('Resolved'));

      expect(screen.getByRole('link', { name: /Shipped reel/ })).toBeVisible();
      expect(
        screen.queryByRole('button', { name: 'Load more resolved' }),
      ).toBeNull();
    });

    it('holds Load more while the next page is on its way', async () => {
      const user = userEvent.setup();
      renderPanel({
        hasMoreResolved: true,
        isLoadingMoreResolved: true,
        onLoadMoreResolved: vi.fn(),
      });

      await user.click(section('Resolved'));

      expect(
        screen.getByRole('button', { name: 'Load more resolved' }),
      ).toBeDisabled();
    });

    it('lets a resolved thread be read but not steered until it is reopened', async () => {
      const onReopenThread = vi.fn();
      const user = userEvent.setup();
      renderPanel({ onReopenThread, openThreadId: 'done' });

      expect(screen.getByTestId('agent-thread-status')).toHaveTextContent(
        'Resolved',
      );
      expect(await screen.findByLabelText('Message')).toBeDisabled();
      expect(screen.getByText('Reopen this thread to steer it.')).toBeVisible();

      await user.click(screen.getByRole('button', { name: 'Reopen' }));

      expect(onReopenThread).toHaveBeenCalledWith('done');
    });
  });

  describe('selecting threads', () => {
    it('resolves every selected thread from one bar, then clears the selection', async () => {
      const onResolveThread = vi.fn();
      const user = userEvent.setup();
      renderPanel({ onResolveThread });

      await user.click(
        screen.getByRole('checkbox', { name: 'Select Pick a hook' }),
      );
      expect(
        screen.getByRole('toolbar', { name: 'Selected threads' }),
      ).toHaveTextContent('1 selected');
      await user.click(
        screen.getByRole('checkbox', { name: 'Select Cut the trailer' }),
      );
      await user.click(screen.getByRole('button', { name: 'Resolve' }));

      await waitFor(() => expect(onResolveThread).toHaveBeenCalledTimes(2));
      expect(onResolveThread).toHaveBeenCalledWith('needs');
      expect(onResolveThread).toHaveBeenCalledWith('running');
      await waitFor(() =>
        expect(screen.queryByRole('toolbar')).not.toBeInTheDocument(),
      );
      expect(screen.getByLabelText('Search threads')).toBeInTheDocument();
    });

    it('selects a range with Shift-click and a whole group with its select-all', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(
        screen.getByRole('checkbox', { name: 'Select Pick a hook' }),
      );
      await user.keyboard('{Shift>}');
      await user.click(
        screen.getByRole('checkbox', { name: 'Select Spring captions' }),
      );
      await user.keyboard('{/Shift}');

      expect(screen.getByRole('toolbar')).toHaveTextContent('4 selected');

      await user.click(
        screen.getByRole('checkbox', { name: 'Select all in Working' }),
      );
      expect(screen.getByRole('toolbar')).toHaveTextContent('2 selected');
    });

    it('keeps a thread selected when its resolve fails, so it can be retried', async () => {
      const onResolveThread = vi.fn(async (id: string) => {
        if (id === 'running') {
          throw new Error('nope');
        }
      });
      const user = userEvent.setup();
      renderPanel({ onResolveThread });

      await user.click(
        screen.getByRole('checkbox', { name: 'Select Pick a hook' }),
      );
      await user.click(
        screen.getByRole('checkbox', { name: 'Select Cut the trailer' }),
      );
      await user.click(screen.getByRole('button', { name: 'Resolve' }));

      await waitFor(() =>
        expect(screen.getByRole('toolbar')).toHaveTextContent('1 selected'),
      );
      expect(
        screen.getByRole('checkbox', { name: 'Select Cut the trailer' }),
      ).toBeChecked();
    });

    it('offers Reopen when every selected thread is resolved', async () => {
      const onReopenThread = vi.fn();
      const user = userEvent.setup();
      renderPanel({ onReopenThread, onResolveThread: vi.fn() });

      await user.click(section('Resolved'));
      await user.click(
        screen.getByRole('checkbox', { name: 'Select Shipped reel' }),
      );
      await user.click(screen.getByRole('button', { name: 'Reopen' }));

      await waitFor(() => expect(onReopenThread).toHaveBeenCalledWith('done'));
    });

    it('clears the selection with Escape', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(
        screen.getByRole('checkbox', { name: 'Select Pick a hook' }),
      );
      await user.keyboard('{Escape}');

      expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    });
  });

  describe('local CLI threads in light view', () => {
    it('blocks steering a local CLI thread in a plain browser instead of billing hosted chatStream', async () => {
      resetDesktopLocalToolsCache();
      renderPanel({
        openThreadId: 'local-thread',
        threads: [
          makeThread('local-thread', 'Local Claude draft', {
            runtimeKey: 'local/claude-cli',
          }),
        ],
      });

      expect(
        await screen.findByText(/only runs in Genfeed Desktop/i),
      ).toBeInTheDocument();
      expect(screen.getByLabelText('Message')).toBeDisabled();
      expect(chatStream).not.toHaveBeenCalled();
    });

    it('routes steering a local CLI thread through the Desktop agent runtime bridge', async () => {
      resetDesktopLocalToolsCache();
      let listener: ((event: IDesktopCliAgentTurnEvent) => void) | null = null;
      const startTurn = vi.fn(async (request: { turnId: string }) => {
        queueMicrotask(() => {
          listener?.({
            event: {
              isPersisted: true,
              sessionId: 'sess-1',
              text: 'Updated locally.',
              toolCalls: [],
              type: 'completed',
            },
            threadId: 'local-thread',
            turnId: request.turnId,
          });
        });
        return { threadId: 'local-thread', turnId: request.turnId };
      });
      (
        window as Window & {
          genfeedDesktop?: unknown;
        }
      ).genfeedDesktop = {
        agentRuntime: {
          cancelTurn: vi.fn(),
          onEvent: vi.fn((cb: (event: IDesktopCliAgentTurnEvent) => void) => {
            listener = cb;
            return () => {
              listener = null;
            };
          }),
          startTurn,
        },
        app: {
          detectLocalTools: vi.fn().mockResolvedValue({
            anyDetected: true,
            claude: true,
            codex: false,
            detected: ['claude'],
            grok: false,
          }),
        },
      };

      try {
        const user = userEvent.setup();
        renderPanel({
          openThreadId: 'local-thread',
          threads: [
            makeThread('local-thread', 'Local Claude draft', {
              brandId: 'brand-a',
              runtimeKey: 'local/claude-cli',
            }),
          ],
        });

        await waitFor(() => {
          expect(screen.getByLabelText('Message')).not.toBeDisabled();
        });
        await user.type(screen.getByLabelText('Message'), 'Tighten the hook');
        await user.click(screen.getByRole('button', { name: 'Send message' }));

        await waitFor(() => {
          expect(startTurn).toHaveBeenCalledWith(
            expect.objectContaining({
              brandId: 'brand-a',
              prompt: 'Tighten the hook',
              runtimeKey: 'local/claude-cli',
              threadId: 'local-thread',
            }),
          );
        });
        expect(chatStream).not.toHaveBeenCalled();
      } finally {
        delete (window as Window & { genfeedDesktop?: unknown }).genfeedDesktop;
        resetDesktopLocalToolsCache();
      }
    });
  });
});
