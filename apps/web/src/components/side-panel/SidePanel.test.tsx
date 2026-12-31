import { AgentOutputHostContext } from '@contexts/ui/agent-output-host-context';
import {
  ContextSidebarPanel,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import type { ContextSidebarSelectionOrigin } from '@genfeedai/props/ui/context-sidebar.props';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { CalendarClock, Send } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SidebarViews from '@/components/sidebar-views/SidebarViews';
import ConversationOutputPage from './ConversationOutputPage';
import SidePanelDetails from './SidePanelDetails';
import SidePanelFrame from './SidePanelFrame';
import SidePanelProvider from './SidePanelProvider';
import SidePanelTabContent from './SidePanelTabContent';
import { useSidePanel } from './side-panel.context';
import { SIDE_PANEL_STORAGE_KEY } from './side-panel-storage.util';
import TopbarSidePanelToggle from './TopbarSidePanelToggle';

const app = vi.hoisted(() => ({
  appIds: new Set<string>(),
  brandId: 'brand-1',
  canReadBrandData: true,
  isBrandScopeResolved: true,
  isPending: false,
  organizationId: 'org-1',
  pathname: '/acme/moonrise/library/references',
  unreadCount: 0,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({ usePathname: () => app.pathname }));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: app.brandId,
    isBrandScopeResolved: app.isBrandScopeResolved,
    organizationId: app.organizationId,
  }),
}));
vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useOrganizationAppAvailability: () => ({
    appIds: app.appIds,
    isPending: app.isPending,
  }),
}));
vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useCanReadBrandData: () => app.canReadBrandData }),
);
vi.mock('@/components/shell/use-notification-inbox', () => ({
  useNotificationInbox: () => ({
    count: { data: { unreadCount: app.unreadCount } },
  }),
}));

// Stand in for the real tabs: each says which brand it loads for.
function FakeTab({ name }: { readonly name: string }) {
  const [brand] = useState(app.brandId);
  return (
    <div>
      <p>{`${name} of ${brand}`}</p>
      <label>
        Search
        <input />
      </label>
    </div>
  );
}
vi.mock('./tabs/AssetsTab', () => ({
  default: () => <FakeTab name="Assets" />,
}));
vi.mock('./tabs/PostTab', () => ({
  default: () => <FakeTab name="Posts" />,
}));
vi.mock('./tabs/NotificationsTab', () => ({
  default: () => <FakeTab name="Notifications" />,
}));

function stubViewport(isCompact: boolean, isSinglePane = isCompact) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    addEventListener: vi.fn(),
    matches:
      (isCompact && query === '(max-width: 767px)') ||
      (isSinglePane && query === '(max-width: 1279px)'),
    media: query,
    removeEventListener: vi.fn(),
  }));
}

type PageProps = {
  /** The page keeps its selection when the panel is hidden. */
  readonly isKept?: boolean;
  readonly initial?: string | null;
  readonly origin?: ContextSidebarSelectionOrigin;
};

function Page({ initial = null, isKept = false, origin = 'user' }: PageProps) {
  const [name, setName] = useState<string | null>(initial);

  return (
    <>
      <button onClick={() => setName('Maya Rivers')} type="button">
        Pick Maya
      </button>
      <button onClick={() => setName('Theo Lane')} type="button">
        Pick Theo
      </button>
      <ContextSidebarPanel
        onClose={() => setName(null)}
        onHide={isKept ? () => undefined : undefined}
        selection={
          name ? { id: name, kind: 'character', origin, title: name } : null
        }
      >
        <p>{`About ${name}`}</p>
      </ContextSidebarPanel>
    </>
  );
}

function tree(page: ReactNode) {
  return (
    <ContextSidebarProvider>
      <SidePanelProvider isAdmin={false} isHosted>
        <TopbarSidePanelToggle isAdminChrome={false} />
        {page}
        <SidePanelFrame>
          <SidePanelDetails />
          <SidePanelTabContent />
          <PanelProbe />
        </SidePanelFrame>
      </SidePanelProvider>
    </ContextSidebarProvider>
  );
}

const panel: { current: ReturnType<typeof useSidePanel> } = { current: null };
function PanelProbe() {
  panel.current = useSidePanel();
  return null;
}

function TopbarSlot() {
  return <div data-testid="topbar-slot" ref={useSidePanel()?.setTopbarSlot} />;
}

const toggle = () => screen.getByTestId('topbar-side-panel-toggle');
const tabNames = () =>
  screen
    .queryAllByRole('tab')
    .map((tab) => tab.getAttribute('aria-label') ?? '');
const activeTab = () => screen.getByRole('tab', { selected: true });
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });

function PostPage({ onClose }: { onClose: () => void }) {
  const [view, setView] = useState('post');
  return (
    <ContextSidebarPanel
      onClose={onClose}
      selection={{
        id: 'post-1',
        kind: 'post',
        origin: 'user',
        title: 'Launch day',
      }}
    >
      <SidebarViews
        activeView={view}
        label="Post sections"
        onViewChange={setView}
        views={[
          { icon: Send, id: 'post', label: 'Post' },
          { icon: CalendarClock, id: 'schedule', label: 'Schedule' },
        ]}
      />
      <p>{`Shows ${view}`}</p>
    </ContextSidebarPanel>
  );
}

describe('side panel', () => {
  beforeEach(() => {
    app.appIds = new Set(['automation', 'library', 'publishing', 'storyboard']);
    app.brandId = 'brand-1';
    app.canReadBrandData = true;
    app.isBrandScopeResolved = true;
    app.isPending = false;
    app.organizationId = 'org-1';
    app.pathname = '/acme/moonrise/library/references';
    app.unreadCount = 0;
    window.localStorage.clear();
    stubViewport(false);
  });

  it('opens on the list of tabs and opens one by its letter', async () => {
    render(tree(<Page />));
    expect(screen.queryByTestId('side-panel-list')).toBeNull();

    fireEvent.click(toggle());

    const list = screen.getByRole('group', { name: 'Open a Tab' });
    expect(list).toHaveFocus();
    expect(
      within(list)
        .getAllByRole('button')
        .map((entry) => entry.textContent),
    ).toEqual([
      'ChatC',
      'AssetsA',
      'ReferencesR',
      'PostP',
      'StoryboardS',
      'Workflow RunsW',
      'NotificationsN',
    ]);

    press('a');

    expect(await screen.findByText('Assets of brand-1')).toBeVisible();
    expect(activeTab()).toHaveAccessibleName('Assets');
    expect(screen.queryByTestId('side-panel-list')).toBeNull();
  });

  it('keeps the letters to the list, never while typing or with a modifier', async () => {
    render(tree(<Page />));
    fireEvent.click(toggle());
    press('a', { metaKey: true });
    expect(tabNames()).toEqual([]);

    press('a');
    const search = await screen.findByLabelText('Search');
    search.focus();
    press('p');

    expect(tabNames()).toEqual(['Assets']);
  });

  it('says why an entry cannot be opened, and does not open it', () => {
    app.appIds = new Set(['library']);
    app.brandId = '';
    render(tree(<Page />));
    fireEvent.click(toggle());

    const assets = screen.getByRole('button', { name: /^Assets/ });
    const post = screen.getByRole('button', { name: /^Post/ });
    expect(assets).toHaveAttribute('aria-disabled', 'true');
    expect(assets).toHaveTextContent('Choose a brand first');
    expect(post).toHaveTextContent('Turned off for this organization');

    fireEvent.click(assets);
    press('p');
    expect(tabNames()).toEqual([]);
  });

  it('keeps one Details tab, named after what the page has selected', () => {
    render(tree(<Page />));
    fireEvent.click(screen.getByText('Pick Maya'));
    expect(tabNames()).toEqual(['Maya Rivers']);
    expect(screen.getByText('About Maya Rivers')).toBeVisible();

    fireEvent.click(screen.getByText('Pick Theo'));
    expect(tabNames()).toEqual(['Theo Lane']);
    expect(screen.getByText('About Theo Lane')).toBeVisible();
  });

  it('gives each view of the selected record a tab, and closes the record from any', () => {
    const onClose = vi.fn();
    render(tree(<PostPage onClose={onClose} />));

    expect(tabNames()).toEqual(['Post', 'Schedule']);
    expect(activeTab()).toHaveAccessibleName('Post');

    fireEvent.click(screen.getByRole('tab', { name: 'Schedule' }));
    expect(activeTab()).toHaveAccessibleName('Schedule');
    expect(screen.getByText('Shows schedule')).toBeVisible();
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Schedule');

    // From behind Chat, a view's tab brings the record back on that view.
    act(() => panel.current?.openTab('chat'));
    expect(tabNames()).toEqual(['Post', 'Schedule', 'Chat']);
    expect(activeTab()).toHaveAccessibleName('Chat');
    fireEvent.click(screen.getByRole('tab', { name: 'Post' }));
    expect(screen.getByText('Shows post')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Close Launch day' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('covers an open tab with a new selection and gives it back on close', async () => {
    render(tree(<Page />));
    fireEvent.click(toggle());
    press('a');
    await screen.findByText('Assets of brand-1');

    fireEvent.click(screen.getByText('Pick Maya'));
    expect(tabNames()).toEqual(['Maya Rivers', 'Assets']);
    expect(activeTab()).toHaveAccessibleName('Maya Rivers');
    // Behind another tab there is nothing mounted to load or poll.
    expect(screen.queryByText('Assets of brand-1')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Close Maya Rivers' }));
    expect(tabNames()).toEqual(['Assets']);
    expect(await screen.findByText('Assets of brand-1')).toBeVisible();
  });

  it('shows the list after the last tab closes', async () => {
    render(tree(<Page />));
    fireEvent.click(toggle());
    press('a');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Close Assets' }),
    );

    expect(tabNames()).toEqual([]);
    expect(screen.getByTestId('side-panel-list')).toHaveFocus();
  });

  it('keeps a selection the page made on its own behind the open tab', async () => {
    const { rerender } = render(tree(null));
    fireEvent.click(toggle());
    press('a');
    await screen.findByText('Assets of brand-1');

    rerender(tree(<Page initial="Maya Rivers" origin="automatic" />));

    expect(activeTab()).toHaveAccessibleName('Assets');
    expect(tabNames()).toEqual(['Maya Rivers', 'Assets']);
  });

  it('keeps tabs open across pages and a reload, but never across brands', async () => {
    const { rerender, unmount } = render(tree(<Page />));
    fireEvent.click(toggle());
    press('a');
    await screen.findByText('Assets of brand-1');

    app.pathname = '/acme/moonrise/publishing/posts';
    rerender(tree(<Page />));
    expect(screen.getByText('Assets of brand-1')).toBeVisible();

    app.brandId = 'brand-2';
    rerender(tree(<Page />));
    expect(tabNames()).toEqual([]);
    expect(screen.queryByText('Assets of brand-1')).toBeNull();

    app.brandId = 'brand-1';
    unmount();
    render(tree(<Page />));
    expect(await screen.findByText('Assets of brand-1')).toBeVisible();
  });

  it('waits for the brand before it opens, so a reload finds the open tab', async () => {
    app.brandId = '';
    app.isBrandScopeResolved = false;
    const { rerender, unmount } = render(tree(<Page />));
    expect(toggle()).toBeDisabled();
    press('j', { metaKey: true });
    expect(tabNames()).toEqual([]);

    app.brandId = 'brand-1';
    app.isBrandScopeResolved = true;
    rerender(tree(<Page />));
    press('j', { metaKey: true });
    expect(tabNames()).toEqual(['Chat']);

    unmount();
    render(tree(<Page />));
    expect(tabNames()).toEqual(['Chat']);
  });

  it('loads the same tab afresh for another brand', async () => {
    const { rerender } = render(tree(<Page />));
    act(() => panel.current?.openTab('assets'));
    await screen.findByText('Assets of brand-1');
    app.brandId = 'brand-2';
    rerender(tree(<Page />));
    act(() => panel.current?.openTab('assets'));
    await screen.findByText('Assets of brand-2');

    // Both brands now have Assets open: switching must remount the tab.
    app.brandId = 'brand-1';
    rerender(tree(<Page />));

    expect(await screen.findByText('Assets of brand-1')).toBeVisible();
    expect(screen.queryByText('Assets of brand-2')).toBeNull();
  });

  it('stores which tabs are open and nothing about their contents', async () => {
    render(tree(<Page />));
    fireEvent.click(screen.getByText('Pick Maya'));
    act(() => panel.current?.openTab('assets'));

    await waitFor(() =>
      expect(
        JSON.parse(window.localStorage.getItem(SIDE_PANEL_STORAGE_KEY) ?? '{}'),
      ).toEqual({
        'org-1:brand-1': {
          activeTab: 'assets',
          isOpen: true,
          tabs: ['assets'],
        },
      }),
    );
  });

  it('ignores a damaged stored state', () => {
    window.localStorage.setItem(
      SIDE_PANEL_STORAGE_KEY,
      JSON.stringify({
        'org-1:brand-1': {
          activeTab: 'payroll',
          isOpen: true,
          tabs: ['payroll', 'post', 'post'],
        },
      }),
    );
    render(tree(<Page />));

    expect(tabNames()).toEqual(['Post']);
    expect(screen.getByTestId('side-panel-list')).toBeVisible();
  });

  it('closes Details so the same record can be picked again', () => {
    render(tree(<Page />));
    fireEvent.click(screen.getByText('Pick Maya'));
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(screen.getByText('Pick Maya'));
    expect(screen.getByText('About Maya Rivers')).toBeVisible();
  });

  it('brings the Details of a kept record back when the panel opens again', async () => {
    render(tree(<Page isKept />));
    fireEvent.click(toggle());
    fireEvent.keyDown(screen.getByTestId('side-panel-list'), { key: 'a' });
    await screen.findByText('Assets of brand-1');
    fireEvent.click(screen.getByText('Pick Maya'));
    expect(screen.getByText('About Maya Rivers')).toBeVisible();

    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle());

    expect(screen.getByText('About Maya Rivers')).toBeVisible();
    expect(tabNames()).toEqual(['Maya Rivers', 'Assets']);
  });

  it('returns focus to the toggle when the panel closes', () => {
    render(tree(<Page />));
    fireEvent.click(toggle());
    expect(screen.getByTestId('side-panel-list')).toHaveFocus();

    act(() => panel.current?.close());

    expect(toggle()).toHaveFocus();
  });

  it('shows the dot for unread notifications only while the panel is closed', () => {
    app.unreadCount = 3;
    render(tree(<Page />));
    expect(screen.getByTestId('side-panel-unread-dot')).toBeVisible();
    expect(toggle()).toHaveAccessibleName(
      'Open Side Panel, 3 unread notifications',
    );

    fireEvent.click(toggle());

    expect(screen.queryByTestId('side-panel-unread-dot')).toBeNull();
    expect(toggle()).toHaveAccessibleName('Close Side Panel');
  });

  it('takes the page area at full width and gives it back on another page', () => {
    const { container, rerender } = render(tree(<Page />));
    fireEvent.click(toggle());
    const aside = container.querySelector('#workspace-context-inspector');
    expect(aside).toHaveAttribute('data-full-width', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Full Width' }));
    expect(aside).toHaveAttribute('data-full-width', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Exit Full Width' }));
    expect(aside).toHaveAttribute('data-full-width', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Full Width' }));
    app.pathname = '/acme/moonrise/publishing/posts';
    rerender(tree(<Page />));
    expect(aside).toHaveAttribute('data-full-width', 'false');
  });

  it('is a drawer with the same tabs on a phone, closed after a reload', async () => {
    window.localStorage.setItem(
      SIDE_PANEL_STORAGE_KEY,
      JSON.stringify({
        'org-1:brand-1': {
          activeTab: 'assets',
          isOpen: true,
          tabs: ['assets', 'post'],
        },
      }),
    );
    stubViewport(true);
    render(tree(<Page />));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(toggle());

    const drawer = screen.getByRole('dialog', { name: 'Side Panel' });
    expect(
      within(drawer)
        .getAllByRole('tab')
        .map((tab) => tab.getAttribute('aria-label')),
    ).toEqual(['Assets', 'Post']);
    expect(await within(drawer).findByText('Assets of brand-1')).toBeVisible();
  });

  describe('with an open project', () => {
    const host = {
      agent: <p>Conversation</p>,
      agentTitle: 'Plan the week',
      onNewThread: vi.fn(),
      threadsPanel: <p>Earlier threads</p>,
    };
    const project = () =>
      tree(
        <>
          <TopbarSlot />
          <AgentOutputHostContext value={host}>
            <ConversationOutputPage>
              <label>
                Clip title
                <input />
              </label>
            </ConversationOutputPage>
          </AgentOutputHostContext>
        </>,
      );
    const output = () => screen.getByLabelText('Clip title');

    beforeEach(() => {
      app.pathname = '/acme/moonrise/clipper/project-1';
    });

    it('shows the project as the Output tab and the title in the top bar', () => {
      const { container } = render(project());

      expect(tabNames()).toEqual(['Output']);
      expect(
        container.querySelector('#workspace-context-inspector'),
      ).toContainElement(output());
      expect(screen.getByText('Conversation')).toBeVisible();
      expect(
        within(screen.getByTestId('topbar-slot')).getByText('Plan the week'),
      ).toBeVisible();
    });

    it('hides and shows the output with the toggle and keeps what was typed', () => {
      render(project());
      fireEvent.change(output(), { target: { value: 'My hook' } });

      fireEvent.click(toggle());
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(toggle());
      expect(activeTab()).toHaveAccessibleName('Output');
      expect(output()).toHaveValue('My hook');
    });

    it('keeps the Output tab beside the others, with no way to close it', async () => {
      render(project());
      expect(screen.queryByRole('button', { name: 'Close Output' })).toBeNull();
      fireEvent.keyDown(activeTab(), { key: 'Delete' });
      expect(output()).toBeVisible();

      act(() => panel.current?.openTab('assets'));
      expect(await screen.findByText('Assets of brand-1')).toBeVisible();
      expect(tabNames()).toEqual(['Output', 'Assets']);
      expect(output()).not.toBeVisible();

      fireEvent.click(screen.getByRole('tab', { name: 'Output' }));
      expect(output()).toBeVisible();
    });

    it('starts on the conversation where only one of the two fits', () => {
      stubViewport(false, true);
      render(project());
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(toggle());
      expect(output()).toBeVisible();
    });

    it('opens the output as a drawer on a phone, with the title on the page', () => {
      stubViewport(true);
      render(project());
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(
        within(screen.getByTestId('conversation-output-page')).getByText(
          'Plan the week',
        ),
      ).toBeVisible();

      fireEvent.click(toggle());

      expect(screen.getByRole('dialog')).toContainElement(output());
    });

    it('gives the panel back when the project closes', () => {
      const { rerender } = render(project());
      rerender(tree(<Page />));
      expect(tabNames()).toEqual([]);
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    });
  });
});
