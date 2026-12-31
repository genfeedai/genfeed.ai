import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentThreadsPanelProps } from '@/components/workspace-shell/props/agent-threads-panel.props';
import type { AccountAdminLink } from '@/props/ui/app-sidebar.props';

const state = vi.hoisted(() => ({
  access: { isAssetGateLocked: false, isSuperAdmin: false },
  approvalsCount: vi.fn(),
  isDesktop: false,
  loadMore: vi.fn(),
  messagesUnread: 0,
  openExternalPath: vi.fn(),
  pendingAppIds: [] as string[],
  pathname: '/acme/brand/agent/thread-1',
  platformRole: 'user',
  prefetch: vi.fn(),
  push: vi.fn(),
  unavailableAppIds: [] as string[],
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ prefetch: state.prefetch, push: state.push }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@genfeedai/agent', () => ({
  useAgentChatStore: (select: (store: { threads: unknown[] }) => unknown) =>
    select({ threads: [] }),
}));
vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({ useAccessState: () => state.access }),
);
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => {
  const brand = { id: 'brand-1', label: 'Brand', slug: 'brand' };
  return {
    useBrand: () => ({
      brandId: 'brand-1',
      brands: [brand],
      selectedBrand: brand,
    }),
  };
});
vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => ({
    currentUser: { platformRole: state.platformRole },
  }),
}));
vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      confirmedOrganizationId: 'org-1',
      isRouteConfirmed: true,
    }),
  }),
);
vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ userId: 'user-1' }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    activeHref: (path: string) => `/acme/brand${path}`,
    brandSlug: 'brand',
    orgSlug: 'acme',
  }),
}));
vi.mock('@/components/shell/use-available-rail-apps', async () => {
  const { APP_RAIL_REGISTRY } = await import(
    '@/components/shell/app-rail/app-rail.registry'
  );
  return {
    useAvailableRailApps: () => ({
      apps: APP_RAIL_REGISTRY.filter(
        (app) =>
          !state.unavailableAppIds.includes(app.id) &&
          !state.pendingAppIds.includes(app.id),
      ),
      installedAppIds: ['library'],
      moduleAccess: {},
      modulePreferences: {},
      possibleApps: APP_RAIL_REGISTRY.filter(
        (app) => !state.unavailableAppIds.includes(app.id),
      ),
    }),
  };
});
vi.mock('@/components/shell/use-approvals-count', () => ({
  useApprovalsCount: (brandId: string | undefined, isEnabled: boolean) =>
    isEnabled ? state.approvalsCount(brandId) : 0,
}));
vi.mock('@/components/shell/use-messages-unread-count', () => ({
  useMessagesUnreadCount: () => state.messagesUnread,
}));
vi.mock('@/hooks/data/tasks/use-workspace-inbox-count', () => ({
  useWorkspaceInboxCount: () => 0,
}));
vi.mock('@/hooks/ui/use-is-desktop-client/use-is-desktop-client', () => ({
  useIsDesktopClient: () => state.isDesktop,
}));
vi.mock('@/lib/desktop/runtime', () => ({
  getDesktopBridge: () => ({
    app: { openExternalPath: state.openExternalPath },
  }),
}));
vi.mock('@/lib/analytics/app-rail-analytics', () => ({
  captureAppRailNavigation: vi.fn(),
}));
vi.mock(
  '@/components/menus/sidebar-search-trigger/SidebarSearchTrigger',
  () => ({
    default: () => <div data-testid="search" />,
  }),
);
vi.mock('@/components/shell/app-rail/RailAccount', () => ({
  default: ({ admin }: { admin?: AccountAdminLink }) => (
    <div data-testid="account">
      {admin ? (
        <a href={admin.href} onClick={admin.onOpen}>
          {admin.label}
        </a>
      ) : null}
    </div>
  ),
}));
vi.mock('@/components/workspace-shell/AgentThreadsPanel', () => ({
  default: ({
    brandId,
    isNewThreadOpen,
    newThreadHref,
    paging,
  }: AgentThreadsPanelProps) => (
    <div data-testid="threads">
      {newThreadHref ? (
        <a
          aria-current={isNewThreadOpen ? 'page' : undefined}
          href={newThreadHref}
        >
          New thread
        </a>
      ) : null}
      {paging?.hasMore ? (
        <button onClick={() => paging.loadMore(brandId ?? null)} type="button">
          Load more
        </button>
      ) : null}
    </div>
  ),
}));
vi.mock('@/components/workspace-shell/agent-thread-directory.provider', () => ({
  useAgentThreadDirectory: () => ({
    agentApiService: {},
    buildThreadHref: (id: string) => `/acme/brand/agent/${id}`,
    isLoading: false,
    paging: { hasMore: true, loadMore: state.loadMore },
    resolution: {},
  }),
}));

import { CommandPaletteService } from '@genfeedai/services/core/command-palette.service';
import { SIDEBAR_ROW_CLASS } from '@/components/menus/item/sidebar-row.constant';
import { useSidebarClose } from '@/components/shell/app-sidebar/sidebar-close.context';
import { readBootRecordText } from '@/lib/boot-record/boot-record';
import AppProtectedSidebar from './AppProtectedSidebar';

const MESSAGES_PATH = '/acme/brand/messages';
const conversations = <div data-testid="conversations" />;

function renderSidebar(
  props: Partial<Parameters<typeof AppProtectedSidebar>[0]> = {},
) {
  return render(
    <AppProtectedSidebar
      brandSlug="brand"
      isAdminRoute={false}
      orgSlug="acme"
      {...props}
    />,
  );
}

const pageNames = () =>
  within(screen.getByTestId('app-sidebar-pages'))
    .getAllByRole('link')
    .map((link) => link.textContent);

function openMore() {
  fireEvent.click(screen.getByTestId('app-sidebar-more'));
  return within(screen.getByTestId('app-sidebar-more-menu'));
}

function ModuleRow() {
  const closeSidebar = useSidebarClose();
  return (
    <button onClick={closeSidebar} type="button">
      {closeSidebar ? 'In the drawer' : 'On desktop'}
    </button>
  );
}

describe('AppProtectedSidebar', () => {
  beforeEach(() => {
    window.localStorage.clear();
    state.approvalsCount.mockReturnValue(0);
    Object.assign(state, {
      access: { isAssetGateLocked: false, isSuperAdmin: false },
      isDesktop: false,
      messagesUnread: 0,
      pendingAppIds: [],
      pathname: '/acme/brand/agent/thread-1',
      platformRole: 'user',
      unavailableAppIds: [],
    });
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        addEventListener: vi.fn(),
        matches: true,
        removeEventListener: vi.fn(),
      })),
    );
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('records who uses this device, so the next person does not get their data', () => {
    document.cookie = 'genfeed_session_tag=tag-1; path=/';
    renderSidebar();

    expect(JSON.parse(readBootRecordText() ?? 'null')).toMatchObject({
      organizationId: 'org-1',
      organizationSlug: 'acme',
      userId: 'user-1',
    });
  });

  it('opens with the assistant and the kept pages above the threads', () => {
    renderSidebar();

    expect(pageNames()).toEqual([
      'Assistant',
      'Approvals',
      'Library',
      'Calendar',
      'Analytics',
    ]);
    expect(screen.getByRole('link', { name: 'Calendar' })).toHaveAttribute(
      'href',
      expect.stringContaining('/publishing/calendar'),
    );
    expect(screen.getByTestId('threads')).toBeInTheDocument();
    expect(screen.getByTestId('account')).toBeInTheDocument();
  });

  it('keeps the assistant first, whatever the person arranged, with no unpin', () => {
    window.localStorage.setItem(
      'genfeed:sidebar:order',
      '["analytics","library"]',
    );
    state.pathname = '/acme/brand/agent';
    renderSidebar();

    expect(pageNames()[0]).toBe('Assistant');
    const assistant = screen.getByRole('link', { name: 'Assistant' });
    expect(assistant).toHaveAttribute('href', '/acme/brand/agent');
    expect(assistant).toHaveAttribute('aria-current', 'page');
    expect(
      screen.queryByRole('button', { name: 'Unpin Assistant from sidebar' }),
    ).toBeNull();
  });

  describe('Approvals', () => {
    it('counts what waits for a decision in the open brand', () => {
      state.approvalsCount.mockReturnValue(4);
      renderSidebar();

      expect(
        screen.getByRole('link', { name: /Approvals.*4 pieces waiting/ }),
      ).toHaveAttribute('href', '/acme/brand/publishing/approvals');
      expect(state.approvalsCount).toHaveBeenCalledWith('brand-1');
    });

    it('keeps the main menu while it is open, and marks only its own row', () => {
      state.pathname = '/acme/brand/publishing/approvals/run-1/item-1';
      renderSidebar({ moduleMenu: <div data-testid="module-menu" /> });

      expect(screen.queryByTestId('module-menu')).toBeNull();
      expect(screen.getByRole('link', { name: 'Approvals' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(
        screen.getByRole('link', { name: 'Calendar' }),
      ).not.toHaveAttribute('aria-current');
    });

    it('comes first after the assistant even in an order saved before it had a row', () => {
      window.localStorage.setItem(
        'genfeed:sidebar:order',
        '["analytics","library"]',
      );
      renderSidebar();

      expect(pageNames()[1]).toBe('Approvals');
    });

    it('is not there, and counts nothing, without Publishing', () => {
      state.unavailableAppIds = ['publishing'];
      renderSidebar();

      expect(pageNames()).not.toContain('Approvals');
      expect(state.approvalsCount).not.toHaveBeenCalled();
    });
  });

  it('starts a new thread from the Threads header, and closes the drawer', () => {
    state.pathname = '/acme/brand/agent/new';
    const onClose = vi.fn();
    renderSidebar({ onClose });

    const link = within(screen.getByTestId('threads')).getByRole('link', {
      name: 'New thread',
    });
    expect(link).toHaveAttribute('href', '/acme/brand/agent/new');
    expect(link).toHaveAttribute('aria-current', 'page');
    fireEvent.click(link);
    expect(onClose).toHaveBeenCalledOnce();
  });

  describe('while the pages the organization has are not known', () => {
    /** Every row in order: its name, or the place it holds. */
    const rows = () =>
      within(screen.getByTestId('app-sidebar-pages'))
        .getAllByRole('listitem', { hidden: true })
        .map((row) => row.textContent || row.dataset.testid);

    it('holds the places of the kept pages, and only those', () => {
      state.pendingAppIds = ['publishing', 'analytics', 'messages'];
      renderSidebar();

      expect(rows()).toEqual([
        'Assistant',
        'app-sidebar-page-pending-approvals',
        'Library',
        'app-sidebar-page-pending-publishing',
        'app-sidebar-page-pending-analytics',
      ]);
    });

    it('offers nothing to open in a held place, under More or in Search', () => {
      state.pendingAppIds = ['publishing', 'analytics'];
      renderSidebar();

      const held = screen.getByTestId('app-sidebar-page-pending-publishing');
      expect(held).toHaveAttribute('aria-hidden', 'true');
      expect(held.querySelector('a, button, input, [tabindex]')).toBeNull();
      expect(pageNames()).toEqual(['Assistant', 'Library']);
      expect(openMore().queryByRole('link', { name: 'Calendar' })).toBeNull();
      expect(
        CommandPaletteService.getAllCommands().map(({ label }) => label),
      ).not.toContain('Go to Calendar');
    });
  });

  it('reaches the brand threads past the loaded page', () => {
    renderSidebar();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

    expect(state.loadMore).toHaveBeenCalledWith('brand-1');
  });

  it('lists only the pages that are not in the sidebar under More', () => {
    renderSidebar();
    const menu = openMore();

    expect(menu.queryByRole('link', { name: 'Library' })).toBeNull();
    expect(menu.getByRole('link', { name: 'Messages' })).toBeInTheDocument();
    expect(menu.getByRole('link', { name: 'Automation' })).toBeInTheDocument();
  });

  it('moves a page into the sidebar from More, and back from its row', () => {
    renderSidebar();
    const menu = openMore();
    fireEvent.click(
      menu.getByRole('button', { name: 'Pin Messages to sidebar' }),
    );
    expect(pageNames()).toContain('Messages');
    expect(menu.queryByRole('link', { name: 'Messages' })).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: 'Unpin Library from sidebar' }),
    );
    expect(pageNames()).not.toContain('Library');
    expect(menu.getByRole('link', { name: 'Library' })).toBeInTheDocument();
  });

  describe('Customize sidebar', () => {
    function openCustomize() {
      fireEvent.click(
        openMore().getByRole('button', { name: 'Customize sidebar' }),
      );
      return within(screen.getByRole('region', { name: 'Customize sidebar' }));
    }
    const done = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    it('takes the place of the pages until Done', () => {
      renderSidebar();
      const panel = openCustomize();
      expect(screen.queryByTestId('app-sidebar-pages')).toBeNull();
      expect(screen.queryByTestId('app-sidebar-more')).toBeNull();
      expect(screen.getByTestId('threads')).toBeInTheDocument();
      expect(panel.getByRole('checkbox', { name: 'Library' })).toBeChecked();

      fireEvent.click(panel.getByRole('checkbox', { name: 'Library' }));
      fireEvent.click(panel.getByRole('checkbox', { name: 'Messages' }));
      done();

      expect(pageNames()).toEqual([
        'Assistant',
        'Approvals',
        'Calendar',
        'Analytics',
        'Messages',
      ]);
      expect(
        openMore().getByRole('link', { name: 'Library' }),
      ).toBeInTheDocument();
    });

    it('reorders with the arrow keys, and remembers it', () => {
      const { unmount } = renderSidebar();
      const panel = openCustomize();
      fireEvent.keyDown(
        panel.getByRole('button', { name: 'Reorder Analytics' }),
        { key: 'ArrowUp' },
      );
      expect(
        panel.getByText(/^Analytics moved to position 3 of/),
      ).toBeInTheDocument();
      done();
      expect(pageNames()).toEqual([
        'Assistant',
        'Approvals',
        'Library',
        'Analytics',
        'Calendar',
      ]);
      unmount();

      renderSidebar();
      expect(pageNames()).toEqual([
        'Assistant',
        'Approvals',
        'Library',
        'Analytics',
        'Calendar',
      ]);
    });

    it('reorders by dragging a handle, until the pointer is released', () => {
      renderSidebar();
      const panel = openCustomize();
      const list = panel.getByRole('list');
      const rowCount = panel.getAllByRole('listitem').length;
      const setPointerCapture = vi.fn();
      Object.assign(list, { setPointerCapture });
      Object.defineProperty(list, 'scrollHeight', { value: rowCount * 32 });
      for (const row of panel.getAllByRole('listitem')) {
        Object.assign(row, { scrollIntoView: vi.fn() });
      }
      vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 100, 200, rowCount * 32),
      );
      fireEvent.pointerDown(
        panel.getByRole('button', { name: 'Reorder Library' }),
        { button: 0 },
      );
      fireEvent.pointerMove(list, { clientY: 100 + 3 * 32 + 5 });
      fireEvent.pointerUp(list);
      fireEvent.pointerMove(list, { clientY: 105 });
      done();

      expect(setPointerCapture).toHaveBeenCalledOnce();
      expect(pageNames()).toEqual([
        'Assistant',
        'Approvals',
        'Calendar',
        'Analytics',
        'Library',
      ]);
    });
  });

  it('tells about unread messages on More while Messages is hidden', () => {
    state.messagesUnread = 3;
    renderSidebar();

    // The same row as the pages above it, not a smaller button.
    expect(screen.getByTestId('app-sidebar-more')).toHaveClass(
      ...SIDEBAR_ROW_CLASS.split(' '),
    );
    expect(screen.getByTestId('app-sidebar-more')).toHaveAccessibleName(
      /Messages: .*3/,
    );
  });

  it('keeps the same rows whichever page is open, and marks More instead', () => {
    const { unmount } = renderSidebar();
    expect(screen.getByTestId('app-sidebar-more')).not.toHaveAttribute(
      'aria-current',
    );
    unmount();

    state.pathname = '/acme/brand/automation';
    renderSidebar();
    expect(pageNames()).toEqual([
      'Assistant',
      'Approvals',
      'Library',
      'Calendar',
      'Analytics',
    ]);
    expect(screen.getByTestId('app-sidebar-more')).toHaveAttribute(
      'aria-current',
      'true',
    );

    fireEvent.click(
      openMore().getByRole('button', { name: 'Pin Automation to sidebar' }),
    );
    expect(pageNames()).toContain('Automation');
    expect(screen.getByTestId('app-sidebar-more')).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('replaces the whole main menu with the conversations until Back', () => {
    state.pathname = MESSAGES_PATH;
    renderSidebar({ moduleMenu: conversations });
    expect(screen.getByTestId('conversations')).toBeInTheDocument();
    for (const testId of ['threads', 'app-sidebar-pages', 'app-sidebar-more']) {
      expect(screen.queryByTestId(testId)).not.toBeInTheDocument();
    }
    expect(screen.getByTestId('account')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByTestId('threads')).toBeInTheDocument();
    expect(pageNames()).toContain('Library');
    expect(screen.queryByTestId('conversations')).not.toBeInTheDocument();
  });

  it('stays on the open page when it is unpinned', () => {
    window.localStorage.setItem('genfeed:sidebar:pages', '{"messages":true}');
    state.pathname = MESSAGES_PATH;
    const onClose = vi.fn();
    renderSidebar({ moduleMenu: conversations, onClose });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Unpin Messages from sidebar' }),
    );

    expect(pageNames()).not.toContain('Messages');
    expect(state.push).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes the phone drawer on a page link, but not on Messages', () => {
    window.localStorage.setItem('genfeed:sidebar:pages', '{"messages":true}');
    const onClose = vi.fn();
    state.pathname = MESSAGES_PATH;
    renderSidebar({ moduleMenu: conversations, onClose });
    const openPage = (name: string) => {
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      fireEvent.click(
        within(screen.getByTestId('app-sidebar-pages')).getByRole('link', {
          name,
        }),
      );
    };

    openPage('Messages');
    expect(onClose).not.toHaveBeenCalled();

    openPage('Library');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('gives the page menu the close of the phone drawer, and none on desktop', () => {
    state.pathname = MESSAGES_PATH;
    const onClose = vi.fn();
    const { unmount } = renderSidebar({ moduleMenu: <ModuleRow />, onClose });
    fireEvent.click(screen.getByRole('button', { name: 'In the drawer' }));
    expect(onClose).toHaveBeenCalledOnce();
    unmount();

    renderSidebar({ moduleMenu: <ModuleRow /> });
    expect(
      screen.getByRole('button', { name: 'On desktop' }),
    ).toBeInTheDocument();
  });

  it('offers Admin in the account menu, only to people who have it', () => {
    const { unmount } = renderSidebar();
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull();
    unmount();

    state.access = { isAssetGateLocked: false, isSuperAdmin: true };
    renderSidebar();
    expect(
      within(screen.getByTestId('account')).getByRole('link', {
        name: 'Admin',
      }),
    ).toHaveAttribute('href', expect.stringContaining('/admin'));
    expect(openMore().queryByRole('link', { name: 'Admin' })).toBeNull();
  });

  it('opens Admin in the browser from the desktop app', async () => {
    const { PlatformRole } = await import('@genfeedai/contracts');
    state.isDesktop = true;
    state.platformRole = PlatformRole.SUPERADMIN;
    renderSidebar();

    const admin = screen.getByRole('link', { name: 'Admin' });
    expect(fireEvent.click(admin)).toBe(false);
    expect(state.openExternalPath).toHaveBeenCalledWith(
      expect.stringContaining('/admin'),
    );
  });

  it('shows the admin sections and their menu on admin routes', () => {
    state.access = { isAssetGateLocked: false, isSuperAdmin: true };
    state.pathname = '/acme/~/admin/overview';
    renderSidebar({ isAdminRoute: true, moduleMenu: conversations });

    expect(screen.getByTestId('conversations')).toBeInTheDocument();
    expect(screen.queryByTestId('threads')).toBeNull();
    expect(screen.queryByTestId('app-sidebar-back')).toBeNull();
    expect(screen.getByTestId('account')).toBeInTheDocument();
  });

  it('shows the conversations again the next time Messages opens', () => {
    const sidebar = (pathname: string) => {
      state.pathname = pathname;
      return (
        <AppProtectedSidebar
          brandSlug="brand"
          isAdminRoute={false}
          moduleMenu={pathname === MESSAGES_PATH ? conversations : undefined}
          orgSlug="acme"
        />
      );
    };
    const { rerender } = render(sidebar(MESSAGES_PATH));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    rerender(sidebar('/acme/brand/library'));
    rerender(sidebar(MESSAGES_PATH));

    expect(screen.getByTestId('conversations')).toBeInTheDocument();
  });

  it('opens pages from Search', () => {
    renderSidebar();
    const goToLibrary = CommandPaletteService.getAllCommands().find(
      (command) => command.label === 'Go to Library',
    );

    void goToLibrary?.action();

    expect(state.push).toHaveBeenCalledWith(
      expect.stringContaining('/library'),
    );
  });

  it('opens pages from Search on a phone, with the drawer closed or open', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
      })),
    );
    const goToLibrary = () =>
      CommandPaletteService.getAllCommands().filter(
        (command) => command.label === 'Go to Library',
      );
    const onCloseDrawer = vi.fn();
    // The column is mounted but hidden; the drawer only while it is open.
    renderSidebar({ onCloseDrawer });
    expect(goToLibrary()).toHaveLength(1);

    const drawer = renderSidebar({ onClose: vi.fn() });
    expect(goToLibrary()).toHaveLength(1);
    void goToLibrary()[0]?.action();
    expect(state.push).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('/library'),
    );
    expect(onCloseDrawer).toHaveBeenCalledOnce();

    drawer.unmount();
    expect(goToLibrary()).toHaveLength(1);
  });

  it('opens Admin from Search in the browser on the desktop app', async () => {
    const { PlatformRole } = await import('@genfeedai/contracts');
    state.isDesktop = true;
    state.platformRole = PlatformRole.SUPERADMIN;
    renderSidebar();

    void CommandPaletteService.getAllCommands()
      .find((command) => command.label === 'Go to Admin')
      ?.action();

    expect(state.openExternalPath).toHaveBeenCalledWith(
      expect.stringContaining('/admin'),
    );
    expect(state.push).not.toHaveBeenCalled();
  });

  it('offers no agent pages while the agent module is off', () => {
    state.unavailableAppIds = ['agent'];
    const { unmount } = renderSidebar();
    expect(screen.queryByRole('link', { name: 'Assistant' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'New thread' })).toBeNull();
    unmount();

    state.access = { isAssetGateLocked: false, isSuperAdmin: true };
    renderSidebar();
    expect(screen.getByRole('link', { name: 'Assistant' })).toHaveAttribute(
      'href',
      '/acme/brand/agent',
    );
  });
});
