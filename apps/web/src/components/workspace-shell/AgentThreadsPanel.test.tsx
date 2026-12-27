import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { type AgentThread, useAgentChatStore } from '@genfeedai/agent';
import { AgentThreadKind, AgentThreadStatus } from '@genfeedai/contracts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentThreadListPaging } from '@/components/workspace-shell/props/agent-thread-directory.props';
import AgentThreadsPanel from './AgentThreadsPanel';

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/~/agent',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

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

/** jsdom lays nothing out, so every observed row counts as in view. */
function stubRowsInView() {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly notify: IntersectionObserverCallback) {}
      disconnect() {}
      observe(target: Element) {
        this.notify(
          [{ isIntersecting: true, target } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        );
      }
      unobserve() {}
    },
  );
}

const apiService = {
  createAgentHandoff: vi.fn(),
  createThreadShare: vi.fn(),
  deleteThreadShare: vi.fn(),
  getMessagesPage: vi.fn(),
  getThreadShares: vi.fn(async () => []),
};
const getThreadHref = (threadId: string) => `/acme/~/agent/${threadId}`;

function renderPanel(
  props: Partial<Parameters<typeof AgentThreadsPanel>[0]> = {},
) {
  const panel = (
    panelProps: Partial<Parameters<typeof AgentThreadsPanel>[0]>,
  ) => (
    <AgentThreadsPanel
      apiService={apiService}
      assistantHref="/acme/~/agent"
      getThreadHref={getThreadHref}
      threads={threads}
      {...panelProps}
    />
  );
  const view = render(panel(props), {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });

  return {
    ...view,
    rerenderPanel: (nextProps: typeof props) =>
      view.rerender(panel({ ...props, ...nextProps })),
  };
}

const row = (id: string) =>
  within(screen.getByTestId(`agent-threads-panel-thread-${id}`));

const section = (name: string) =>
  screen.getByRole('button', { name: new RegExp(`^${name}`) });

describe('AgentThreadsPanel', () => {
  beforeEach(() => {
    window.localStorage.removeItem('genfeed:sidebar:thread-row-size');
    useAgentChatStore.setState({ snoozedThreadIds: new Set<string>() });
  });

  it('shows the API page dates in order even when previews are older or a later page has a pin', () => {
    const first = [
      makeThread('z', 'Newest', {
        updatedAt: '2025-12-21T12:00:00Z',
        lastActivityAt: '2025-11-06T12:00:00Z',
      }),
      makeThread('b', 'Second', { updatedAt: '2025-11-22T12:00:00Z' }),
    ];
    const next = [
      makeThread('a', 'Third', {
        updatedAt: '2025-11-22T12:00:00Z',
        isPinned: true,
      }),
      makeThread('c', 'Fourth', {
        updatedAt: '2025-10-25T12:00:00Z',
        lastActivityAt: '2025-12-21T12:00:00Z',
      }),
    ];
    const { rerenderPanel } = renderPanel({ threads: first });
    expect(row('z').getByRole('link')).toHaveTextContent('Dec 21');
    rerenderPanel({ threads: [...next, ...first] });
    expect(
      screen
        .getAllByRole('link')
        .slice(1)
        .map((link) => link.getAttribute('href')),
    ).toEqual(['z', 'b', 'a', 'c'].map(getThreadHref));
    expect(row('c').getByRole('link')).toHaveTextContent('Oct 25');
  });

  it('remembers compact rows and keeps the status accessible alongside a date', async () => {
    const user = userEvent.setup();
    const panel = renderPanel();
    expect(screen.getByText('Runs all your threads')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    (await screen.findByRole('menuitem', { name: /Row size/ })).focus();
    await user.keyboard('{ArrowRight}');
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Compact' }),
    );
    expect(screen.getByRole('button', { name: 'Filters' })).toBeVisible();
    expect(screen.queryByText('Runs all your threads')).toBeNull();
    panel.unmount();
    renderPanel();
    expect(screen.queryByText('Parked last week')).toBeNull();
    expect(row('old').getByRole('link')).toHaveAccessibleName(
      /Old idea.*Idle.*Oct 29/,
    );
    expect(row('needs').getByRole('link')).toHaveAccessibleName(
      /Pick a hook.*Needs you/,
    );
    expect(row('running').getByRole('link')).not.toHaveTextContent('Oct 29');
    expect(row('ready').getByText('Ready for review')).toBeVisible();
    await user.click(row('ready').getByRole('checkbox'));
    expect(row('ready').getByRole('checkbox')).toBeChecked();
  });

  it('says how long ago a thread moved today, and keeps counting', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 10, 5, 9, 10));
      renderPanel({
        threads: [
          makeThread('running', 'Cut the trailer', {
            updatedAt: new Date(2026, 10, 5, 9, 5).toISOString(),
            runStatus: 'running',
          }),
        ],
      });
      const row = screen.getByTestId('agent-threads-panel-thread-running');
      expect(row).toHaveTextContent('5m');
      expect(row).not.toHaveTextContent('AM');

      act(() => vi.advanceTimersByTime(60_000));
      expect(row).toHaveTextContent('6m');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['missing', undefined],
    ['invalid', 'not a date'],
  ])(
    'gives the title the whole row when the date is %s',
    (_case, updatedAt) => {
      renderPanel({
        threads: [
          {
            ...makeThread('running', 'Cut the trailer', {
              runStatus: 'running',
            }),
            // The type requires a date, but nothing checks the response for one.
            updatedAt: updatedAt as string,
          },
        ],
      });

      const link = screen.getByRole('link', { name: /Cut the trailer/ });
      expect(link.lastElementChild).toHaveTextContent('Cut the trailer');
    },
  );

  it('shows what needs the operator, what runs and what is ready, and never the master', () => {
    renderPanel();

    expect(screen.queryByText('Master')).toBeNull();
    const list = within(screen.getByTestId('agent-threads-panel-list'));
    expect(list.queryByRole('heading')).toBeNull();
    expect(
      list.getAllByRole('link').map((link) => link.getAttribute('href')),
    ).toEqual(['needs', 'running', 'child', 'ready', 'old'].map(getThreadHref));
    expect(screen.getByRole('link', { name: /Pick a hook/ })).toBeVisible();
    expect(row('needs').getByText('Needs input')).toBeVisible();
    expect(screen.getByRole('link', { name: /Cut the trailer/ })).toBeVisible();
    expect(screen.getByRole('link', { name: /Spring captions/ })).toBeVisible();
  });

  it('folds only snoozed and resolved ones, each with its count', () => {
    useAgentChatStore.getState().setThreadSnoozed('running', true);
    renderPanel();

    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Snoozed1', 'Resolved1']);
    expect(screen.getByRole('link', { name: /Old idea/ })).toBeVisible();
    for (const name of ['Snoozed', 'Resolved']) {
      expect(section(name)).toHaveAttribute('aria-expanded', 'false');
    }
    expect(screen.queryByRole('link', { name: /Shipped reel/ })).toBeNull();
  });

  it('keeps snoozed and resolved at the foot, out of the list that scrolls', async () => {
    const user = userEvent.setup();
    useAgentChatStore.getState().setThreadSnoozed('running', true);
    renderPanel();
    const foot = screen.getByTestId('agent-threads-panel-foot');

    expect(foot).toContainElement(section('Snoozed'));
    expect(foot).toContainElement(section('Resolved'));
    expect(foot).not.toContainElement(row('needs').getByRole('link'));
    expect(foot).not.toContainElement(row('old').getByRole('link'));

    await user.click(section('Resolved'));
    expect(foot).toContainElement(
      screen.getByRole('link', { name: /Shipped reel/ }),
    );
  });

  it('fades both scroll areas instead of slicing the row above the account', () => {
    renderPanel();

    expect(screen.getByTestId('agent-threads-panel-list')).toHaveClass(
      'scroll-fade-y',
    );
    // The foot only scrolls once a group is open.
    const foot = screen.getByTestId('agent-threads-panel-foot');
    expect(foot).not.toHaveClass('scroll-fade-y');
    expect(foot).toHaveClass(
      'has-[h3>button[aria-expanded=true]]:scroll-fade-y',
    );
  });

  it('folds and opens one group without the others', async () => {
    const user = userEvent.setup();
    renderPanel();

    expect(row('old').getByRole('link')).toBeVisible();
    expect(screen.getByRole('link', { name: /Spring captions/ })).toBeVisible();

    await user.click(section('Resolved'));
    expect(screen.getByRole('link', { name: /Shipped reel/ })).toBeVisible();
    expect(row('done').getByText('Resolved')).toBeVisible();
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

  it('links to the new thread page from the header, also while searching', async () => {
    const user = userEvent.setup();
    const href = '/acme/~/agent/new';
    const { rerenderPanel } = renderPanel({ newThreadHref: href });
    const link = () => screen.getByRole('link', { name: 'New thread' });

    expect(link()).toHaveAttribute('href', href);
    expect(link()).not.toHaveAttribute('aria-current');
    await user.click(screen.getByTestId('agent-threads-panel-search'));
    expect(link()).toBeVisible();

    rerenderPanel({ isNewThreadOpen: true });
    expect(link()).toHaveAttribute('aria-current', 'page');
  });

  it('keeps the New thread button when the list is empty', () => {
    renderPanel({ onNewThread: vi.fn(), threads: [] });

    expect(screen.getByRole('button', { name: 'New thread' })).toBeVisible();
  });

  it('starts with the first thread even when all work is done', () => {
    renderPanel({
      threads: [makeThread('old', 'Old idea', { runStatus: 'completed' })],
    });

    const list = screen.getByTestId('agent-threads-panel-list');
    expect(list.firstElementChild?.tagName).toBe('UL');
    expect(within(list).queryByRole('heading')).toBeNull();
    expect(row('old').getByText('Done')).toBeVisible();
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

  it('opens search from its icon, ready to type, and folds it away unused', async () => {
    const user = userEvent.setup();
    renderPanel();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Threads' })).toBeVisible();

    const open = () =>
      user.click(screen.getByRole('button', { name: 'Search threads' }));
    await open();
    expect(screen.getByLabelText('Search threads')).toHaveFocus();
    await user.tab();
    expect(screen.queryByRole('textbox')).toBeNull();

    // A search in use stays when the focus leaves it; Escape ends it.
    await open();
    await user.keyboard('shipped');
    await user.click(screen.getByRole('link', { name: /Shipped reel/ }));
    expect(screen.getByLabelText('Search threads')).toHaveValue('shipped');
    await user.type(screen.getByLabelText('Search threads'), '{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('link', { name: /Cut the trailer/ })).toBeVisible();
  });

  it('says so when nothing matches', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.type(screen.getByLabelText('Search threads'), 'zzz');

    expect(screen.getByText('No threads match.')).toBeVisible();
  });

  it('pins the assistant above every thread, linked to its own page', () => {
    renderPanel({ isAssistantOpen: true });

    const assistant = screen.getByRole('link', { name: /Assistant/ });
    expect(assistant).toHaveAttribute('href', '/acme/~/agent');
    expect(assistant).toHaveAttribute('aria-current', 'page');
    expect(assistant).not.toHaveTextContent('Idle');
    expect(
      assistant.compareDocumentPosition(row('needs').getByRole('link')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('keeps the assistant in reach of an empty list and of a search with no match', async () => {
    const user = userEvent.setup();
    const empty = renderPanel({ threads: [] });
    expect(screen.getByRole('link', { name: /Assistant/ })).toBeVisible();
    empty.unmount();

    renderPanel();
    await user.type(screen.getByLabelText('Search threads'), 'zzz');
    expect(screen.getByRole('link', { name: /Assistant/ })).toBeVisible();
  });

  it('opens a thread on a plain click and keeps the link for a new tab', async () => {
    const onOpenThread = vi.fn();
    const user = userEvent.setup();
    renderPanel({ onOpenThread });

    const row = screen.getByRole('link', { name: /Spring captions/ });
    expect(row).toHaveAttribute('href', '/acme/~/agent/ready');
    await user.click(row);

    expect(onOpenThread).toHaveBeenCalledWith('ready');
    expect(screen.getByLabelText('Search threads')).toBeVisible();
  });

  it('marks only the thread on screen as the current row', () => {
    renderPanel({ openThreadId: 'ready' });

    expect(
      screen
        .getAllByRole('link')
        .filter((link) => link.getAttribute('aria-current') === 'page'),
    ).toEqual([screen.getByRole('link', { name: /Spring captions/ })]);
  });

  it('unfolds the group of the open thread and highlights its row', async () => {
    const user = userEvent.setup();
    useAgentChatStore.getState().setThreadSnoozed('running', true);
    renderPanel({ openThreadId: 'running' });

    expect(section('Snoozed')).toHaveAttribute('aria-expanded', 'true');
    const openRow = screen.getByTestId('agent-threads-panel-thread-running');
    expect(openRow).toBeVisible();
    expect(within(openRow).getByRole('link')).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(section('Resolved')).toHaveAttribute('aria-expanded', 'false');

    // Folding it by hand still leaves the open thread in sight, once.
    await user.click(section('Snoozed'));
    expect(section('Snoozed')).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.getAllByTestId('agent-threads-panel-thread-running'),
    ).toHaveLength(1);
  });

  it('unfolds a group when one of its threads is opened later', () => {
    useAgentChatStore.getState().setThreadSnoozed('running', true);
    const { rerenderPanel } = renderPanel();
    expect(section('Snoozed')).toHaveAttribute('aria-expanded', 'false');

    rerenderPanel({ openThreadId: 'running' });

    expect(section('Snoozed')).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getByTestId('agent-threads-panel-thread-running'),
    ).toBeVisible();
  });

  describe('bringing the open thread into view', () => {
    const LIST_HEIGHT = 600;

    /** Lays the list out at 0–600 with every row at `rowTop`, less its scroll. */
    function layOutRowsAt(rowTop: number) {
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
        function (this: Element) {
          const list = this.closest('[data-testid="agent-threads-panel-list"]');
          return this === list
            ? new DOMRect(0, 0, 280, LIST_HEIGHT)
            : new DOMRect(0, rowTop - (list?.scrollTop ?? 0), 280, 56);
        },
      );
    }
    const list = () => screen.getByTestId('agent-threads-panel-list');

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('scrolls to a thread opened below the fold', () => {
      layOutRowsAt(1246);
      const { rerenderPanel } = renderPanel();
      expect(list().scrollTop).toBe(0);

      rerenderPanel({ openThreadId: 'old' });

      expect(list().scrollTop).toBe(1246 + 56 - LIST_HEIGHT);
    });

    it('stops the row above the bottom fade', () => {
      layOutRowsAt(1246);
      const readStyle = window.getComputedStyle.bind(window);
      vi.spyOn(window, 'getComputedStyle').mockImplementation((element) =>
        Object.assign(readStyle(element), { scrollPaddingBottom: '32px' }),
      );
      const { rerenderPanel } = renderPanel();

      rerenderPanel({ openThreadId: 'old' });

      expect(list().scrollTop).toBe(1246 + 56 - (LIST_HEIGHT - 32));
    });

    it('stops the row below the top fade', () => {
      layOutRowsAt(200);
      const readStyle = window.getComputedStyle.bind(window);
      vi.spyOn(window, 'getComputedStyle').mockImplementation((element) =>
        Object.assign(readStyle(element), { scrollPaddingTop: '32px' }),
      );
      const { rerenderPanel } = renderPanel();
      list().scrollTop = 900;

      rerenderPanel({ openThreadId: 'old' });

      expect(list().scrollTop).toBe(200 - 32);
    });

    it('scrolls once the open thread arrives in the list', () => {
      layOutRowsAt(1246);
      const { rerenderPanel } = renderPanel({
        openThreadId: 'old',
        threads: threads.filter((thread) => thread.id !== 'old'),
      });
      expect(list().scrollTop).toBe(0);

      rerenderPanel({ threads });

      expect(list().scrollTop).toBe(702);
    });

    it('scrolls the foot again on a return to a thread kept there', () => {
      const foot = () => screen.getByTestId('agent-threads-panel-foot');
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
        function (this: Element) {
          return this === foot()
            ? new DOMRect(0, 0, 280, 200)
            : new DOMRect(0, 400 - foot().scrollTop, 280, 56);
        },
      );
      const { rerenderPanel } = renderPanel({ openThreadId: 'done' });
      expect(foot().scrollTop).toBe(256);

      rerenderPanel({ openThreadId: 'running' });
      foot().scrollTop = 0;
      rerenderPanel({ openThreadId: 'done' });

      expect(foot().scrollTop).toBe(256);
    });

    it('leaves the list alone when the row is already visible', () => {
      layOutRowsAt(300);
      renderPanel({ openThreadId: 'old' });

      expect(list().scrollTop).toBe(0);
    });

    it('does not pull the list back after the person scrolls away', () => {
      layOutRowsAt(1246);
      const { rerenderPanel } = renderPanel({ openThreadId: 'old' });
      list().scrollTop = 40;

      rerenderPanel({ threads: [...threads] });

      expect(list().scrollTop).toBe(40);
    });

    it('does not move a list the person is already scrolling when the row arrives', () => {
      layOutRowsAt(1246);
      const { rerenderPanel } = renderPanel({
        openThreadId: 'old',
        threads: threads.filter((thread) => thread.id !== 'old'),
      });
      fireEvent.wheel(list());

      rerenderPanel({ threads });

      expect(list().scrollTop).toBe(0);
    });
  });

  it('shows what a thread made as its picture', async () => {
    stubRowsInView();
    renderPanel();

    const picture = (id: string) => row(id).getByTestId('agent-thread-picture');
    // The player loads with the first video.
    await waitFor(() => {
      expect(picture('child').querySelector('video')).toHaveAttribute(
        'src',
        'https://cdn.example.com/trailer.mp4#t=0.001',
      );
    });
    vi.unstubAllGlobals();
    // Nothing made yet: the initials of the title, kept out of the link's name.
    expect(picture('needs')).toHaveTextContent(/^PH$/);
    expect(picture('ready')).toHaveTextContent(/^SC$/);
    expect(
      screen.getByRole('link', { name: /^Pick a hook/ }),
    ).toBeInTheDocument();
  });

  it('loads the thumbnail of a generated picture, not the original', () => {
    // jsdom loads no pictures, and the avatar draws one only once it has.
    vi.stubGlobal(
      'Image',
      class {
        complete = true;
        naturalWidth = 1;
        src = '';
        addEventListener() {}
        removeEventListener() {}
      },
    );
    renderPanel({
      threads: [
        makeThread('portrait', 'Founder portrait', {
          lastGeneratedAssetThumbnailUrl:
            'https://cdn.example.com/portrait.webp',
          lastGeneratedAssetUrl: 'https://cdn.example.com/portrait.png',
          runStatus: 'running',
        }),
        makeThread('newer', 'Newer portrait', {
          generatedAssets: {
            count: 1,
            latest: [
              { kind: 'image', url: 'https://cdn.example.com/newer.png' },
            ],
          },
          lastGeneratedAssetThumbnailUrl:
            'https://cdn.example.com/portrait.webp',
          lastGeneratedAssetUrl: 'https://cdn.example.com/portrait.png',
        }),
      ],
    });

    expect(
      row('portrait').getByTestId('agent-thread-picture').querySelector('img'),
    ).toHaveAttribute('src', 'https://cdn.example.com/portrait.webp');
    // The thumbnail on the thread is of the picture its reply showed.
    expect(
      row('newer').getByTestId('agent-thread-picture').querySelector('img'),
    ).toHaveAttribute('src', 'https://cdn.example.com/newer.png');
    vi.unstubAllGlobals();
  });

  it('shows the first frame and length of a video that is the newest thing', async () => {
    stubRowsInView();
    const reel = {
      generatedAssets: {
        count: 2,
        latest: [
          // Stored files carry no extension: the kind says what it is.
          {
            durationSeconds: 24,
            kind: 'video' as const,
            url: 'https://cdn.example.com/ingredients/videos/reel',
          },
          { kind: 'image' as const, url: 'https://cdn.example.com/cover' },
        ],
      },
      lastGeneratedAssetUrl: 'https://cdn.example.com/cover',
    };
    renderPanel({
      threads: [
        makeThread('reel', 'Spring reel', reel),
        makeThread('cutting', 'Cut again', { ...reel, runStatus: 'running' }),
      ],
    });

    await waitFor(() => {
      expect(
        row('reel').getByTestId('agent-thread-picture').querySelector('video'),
      ).toHaveAttribute(
        'src',
        'https://cdn.example.com/ingredients/videos/reel#t=0.001',
      );
    });
    expect(
      row('reel').getByTestId('agent-thread-picture-length'),
    ).toHaveTextContent('0:24');
    // The spinner covers the picture while the thread works.
    expect(
      row('cutting').queryByTestId('agent-thread-picture-length'),
    ).toBeNull();
    vi.unstubAllGlobals();
  });

  it('opens a video only once its row nears the view', () => {
    renderPanel();

    expect(
      row('child').getByTestId('agent-thread-picture').querySelector('video'),
    ).toBeNull();
  });

  it('shares the frame between the newest pictures and counts the rest', () => {
    const image = (name: string) => ({
      kind: 'image' as const,
      thumbnailUrl: `https://cdn.example.com/${name}.webp`,
      url: `https://cdn.example.com/${name}.png`,
    });
    const names = ['a', 'b', 'c', 'd'];
    renderPanel({
      threads: [
        makeThread('carousel', 'Holiday carousel', {
          generatedAssets: { count: 7, latest: names.map(image) },
        }),
        makeThread('pair', 'Two covers', {
          generatedAssets: { count: 2, latest: ['a', 'b'].map(image) },
        }),
        makeThread('single', 'One cover', {
          generatedAssets: { count: 1, latest: [image('a')] },
        }),
      ],
    });
    const mosaic = (id: string) =>
      row(id).queryByTestId('agent-thread-picture-mosaic');

    const sources = [
      ...(mosaic('carousel')?.querySelectorAll('img') ?? []),
    ].map((img) => decodeURIComponent(img.getAttribute('src') ?? ''));
    expect(sources).toHaveLength(4);
    names.forEach((name, index) => {
      expect(sources[index]).toContain(`${name}.webp`);
    });
    expect(mosaic('carousel')).toHaveTextContent(/^\+3$/);
    expect(mosaic('pair')?.querySelectorAll('img')).toHaveLength(2);
    expect(mosaic('pair')).toHaveTextContent('');
    expect(mosaic('single')).toBeNull();
  });

  it('shows the logo of the brand for a thread that made words only', () => {
    vi.stubGlobal(
      'Image',
      class {
        complete = true;
        naturalWidth = 1;
        src = '';
        addEventListener() {}
        removeEventListener() {}
      },
    );
    const brands = [
      { id: 'brand-a', label: 'Moonrise', logoUrl: '/moonrise.png' },
      { id: 'brand-b', label: 'Second' },
    ];
    const words = {
      attentionState: 'updated',
      lastAssistantPreview: 'Done',
    } as const;
    renderPanel({
      brands,
      threads: [
        makeThread('captions', 'Captions', { ...words, brandId: 'brand-a' }),
        makeThread('no-logo', 'Email', { ...words, brandId: 'brand-b' }),
      ],
    });
    const picture = (id: string) => row(id).getByTestId('agent-thread-picture');

    expect(picture('captions').querySelector('img')).toHaveAttribute(
      'src',
      '/moonrise.png',
    );
    expect(picture('no-logo').querySelector('img')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('marks on the picture what runs, what waits and what failed', () => {
    renderPanel({
      threads: [
        makeThread('needs', 'Pick a hook', { pendingInputCount: 1 }),
        makeThread('failed', 'Podcast clips', { runStatus: 'failed' }),
        makeThread('running', 'Cut the trailer', { runStatus: 'running' }),
        makeThread('ready', 'Captions', { attentionState: 'updated' }),
      ],
    });
    const marks = (id: string) => [
      row(id).queryAllByTestId('agent-thread-picture-mark').length,
      row(id).queryAllByTestId('agent-thread-picture-running').length,
    ];

    expect(marks('needs')).toEqual([1, 0]);
    expect(marks('failed')).toEqual([1, 0]);
    expect(marks('running')).toEqual([0, 1]);
    expect(marks('ready')).toEqual([0, 0]);
  });

  it('shows an icon for a thread whose latest work is sound', () => {
    renderPanel({
      threads: [
        makeThread('song', 'Theme song', {
          lastGeneratedAssetUrl: 'https://cdn.example.com/theme.mp3',
          runStatus: 'running',
        }),
      ],
    });

    const picture = row('song').getByTestId('agent-thread-picture');
    expect(picture.querySelector('svg')).not.toBeNull();
    expect(picture).toHaveTextContent('');
  });

  it('names each status in the words of the list, before the preview', () => {
    renderPanel({
      threads: [
        makeThread('approve', 'Price a week', {
          pendingInputCount: 1,
          runtimeState: 'awaiting_confirmation',
        }),
        makeThread('answer', 'Pick a hook', { pendingInputCount: 1 }),
        makeThread('running', 'Cut the trailer', { runStatus: 'running' }),
        makeThread('failed', 'Podcast clips', {
          lastAssistantPreview: 'The provider did not answer.',
          runStatus: 'failed',
        }),
        makeThread('quiet', 'Old idea', {
          lastAssistantPreview: 'Parked last week',
        }),
      ],
    });

    expect(row('approve').getByText('Needs approval')).toBeVisible();
    expect(row('answer').getByText('Needs input')).toBeVisible();
    expect(row('running').getByText('Working')).toBeVisible();
    // A line each, the status first.
    expect(row('failed').getByRole('link')).toHaveTextContent(
      /Failed\s*The provider did not answer\./,
    );
    expect(row('quiet').queryByText('Idle')).toBeNull();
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
      expect(section('Snoozed')).toHaveTextContent('Snoozed1');
      panel.unmount();
      act(() =>
        store.settleUiActionRun('video', 'take', { status: 'completed' }),
      );
      renderPanel({ threads: useAgentChatStore.getState().threads });
      expect(row('video').getByText('Ready for review')).toBeVisible();
      expect(screen.queryByText('Snoozed')).toBeNull();
    });

    it('snoozes a working row, finds it by search and lets the operator restore it', async () => {
      const user = userEvent.setup();
      renderPanel();
      await user.click(
        screen.getByRole('button', { name: 'Actions for Pick a hook' }),
      );
      expect(
        await screen.findByRole('menuitem', { name: 'Hand Off' }),
      ).toBeVisible();
      expect(
        screen.queryByRole('menuitem', { name: 'Wait for generation' }),
      ).toBeNull();
      await user.keyboard('{Escape}');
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
      expect(row('running').getByText('Working')).toBeVisible();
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
      expect(section('Resolved')).toHaveTextContent('Resolved1+');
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
  });

  describe('threads past the loaded ones', () => {
    const makePaging = (fields: Partial<AgentThreadListPaging> = {}) => ({
      hasMore: true,
      isLoadingMore: false,
      loadAll: vi.fn(),
      loadMore: vi.fn(),
      ...fields,
    });
    const search = () => screen.getByLabelText('Search threads');

    it('offers Load more at the end of the list, for the brand on screen', async () => {
      const paging = makePaging();
      const user = userEvent.setup();
      renderPanel({ brandId: 'brand-b', paging });
      expect(
        screen.getByTestId('agent-threads-panel-list').lastElementChild
          ?.lastElementChild,
      ).toHaveTextContent('Load more');

      await user.click(screen.getByRole('button', { name: 'Load more' }));

      expect(paging.loadMore).toHaveBeenCalledExactlyOnceWith('brand-b');
    });

    it('offers no Load more once every thread is loaded', () => {
      renderPanel({ paging: makePaging({ hasMore: false }) });

      expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    });

    it('offers Load more when no loaded thread belongs to the brand', async () => {
      const paging = makePaging();
      const user = userEvent.setup();
      renderPanel({ brandId: 'brand-z', paging });

      expect(screen.queryByText('No threads yet.')).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Load more' }));

      expect(paging.loadMore).toHaveBeenCalledExactlyOnceWith('brand-z');
    });

    it('searches the pages that are left, and says so until they are read', async () => {
      const paging = makePaging();
      const user = userEvent.setup();
      const { rerenderPanel } = renderPanel({ paging });

      await user.type(search(), 'conversation 38');
      expect(paging.loadAll).toHaveBeenCalled();

      rerenderPanel({ paging: { ...paging, isLoadingMore: true } });
      expect(screen.getByRole('status')).toHaveTextContent(
        'Searching all your threads…',
      );
      expect(screen.queryByText('No threads match.')).toBeNull();

      const finished = { ...paging, hasMore: false };
      rerenderPanel({ paging: finished });
      expect(screen.getByText('No threads match.')).toBeVisible();

      rerenderPanel({
        paging: finished,
        threads: [...threads, makeThread('thread-38', 'Conversation 38')],
      });
      expect(
        screen.getByRole('link', { name: /Conversation 38/ }),
      ).toBeVisible();
    });

    it('keeps searching while the resolved threads are read', async () => {
      const user = userEvent.setup();
      renderPanel({ isLoadingResolved: true });

      await user.type(search(), 'nothing like this');

      expect(screen.getByRole('status')).toHaveTextContent(
        'Searching all your threads…',
      );
      expect(screen.queryByText('No threads match.')).toBeNull();
    });

    it('offers a retry, not an empty result, when a search cannot read a page', async () => {
      const onRetryLoad = vi.fn();
      const user = userEvent.setup();
      const { rerenderPanel } = renderPanel({ paging: makePaging() });
      await user.type(search(), 'conversation 38');

      rerenderPanel({ hasLoadFailed: true, onRetryLoad, paging: makePaging() });

      expect(screen.queryByText('No threads match.')).toBeNull();
      await user.click(
        within(screen.getByRole('alert')).getByRole('button', {
          name: 'Try again',
        }),
      );
      expect(onRetryLoad).toHaveBeenCalledTimes(1);
    });

    it('offers the retry where Load more was when the next page fails', () => {
      const { rerenderPanel } = renderPanel({ paging: makePaging() });

      rerenderPanel({ hasLoadFailed: true, paging: makePaging() });

      expect(
        within(screen.getByTestId('agent-threads-panel-list')).getByRole(
          'alert',
        ),
      ).toBeVisible();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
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

    it('starts a selection from the row menu, for a person who cannot hover', async () => {
      const user = userEvent.setup();
      renderPanel({ onResolveThread: vi.fn() });
      const openMenu = () =>
        user.click(
          screen.getByRole('button', { name: 'Actions for Pick a hook' }),
        );

      await openMenu();
      await user.click(await screen.findByRole('menuitem', { name: 'Select' }));

      expect(
        screen.getByRole('checkbox', { name: 'Select Pick a hook' }),
      ).toBeChecked();
      expect(
        screen.getByRole('toolbar', { name: 'Selected threads' }),
      ).toHaveTextContent('1 selected');

      await openMenu();
      await screen.findByRole('menu');
      expect(screen.queryByRole('menuitem', { name: 'Select' })).toBeNull();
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
        screen.getByRole('checkbox', { name: 'Select all in Threads' }),
      );
      expect(screen.getByRole('toolbar')).toHaveTextContent('5 selected');
      await user.click(
        screen.getByRole('checkbox', { name: 'Select all in Resolved' }),
      );
      expect(screen.getByRole('toolbar')).toHaveTextContent('6 selected');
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

  it('says the threads could not be read, and asks again', () => {
    const onRetryLoad = vi.fn();
    renderPanel({ hasLoadFailed: true, onRetryLoad, threads: [] });

    expect(screen.getByRole('alert')).toHaveTextContent(
      "Couldn't load your threads.",
    );
    expect(screen.queryByText('No active threads')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetryLoad).toHaveBeenCalledOnce();
  });
});
