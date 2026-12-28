import { queryClientWrapper } from '@app-tests/query-client.harness';
import {
  act,
  render as renderWithoutQueryClient,
  screen,
} from '@testing-library/react';
import { type ReactElement, type ReactNode, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';

interface MockThread {
  id: string;
  lastMessage?: string;
  title?: string;
}

interface MockAgentStoreState {
  activeThreadId: string | null;
  threads: MockThread[];
}

const useMockAgentChatStore = create<MockAgentStoreState>(() => ({
  activeThreadId: null,
  threads: [],
}));

// Reactive search-params external store mirroring Next.js App Router updates.
let currentSearch = '';
const searchListeners = new Set<() => void>();

function setSearchParams(next: string) {
  currentSearch = next;
  for (const listener of searchListeners) {
    listener();
  }
}

function useReactiveSearchParams(): URLSearchParams {
  const value = useSyncExternalStore(
    (listener) => {
      searchListeners.add(listener);
      return () => searchListeners.delete(listener);
    },
    () => currentSearch,
    () => '',
  );
  return new URLSearchParams(value);
}

const state = vi.hoisted(() => ({
  bodyRenders: 0,
  latestRegisteredThreads: [] as MockThread[],
  latestSidebarHrefs: [] as string[],
  layoutRenders: 0,
  pathname: '/org-123/brand-123/library/assets',
}));

const mockRouter = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'brand-123', orgSlug: 'org-123' }),
  usePathname: () => state.pathname,
  useRouter: () => mockRouter,
  useSearchParams: () => useReactiveSearchParams(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) =>
      namespace === 'pages.organizationLanding' ||
      namespace === 'common.menu' ||
      namespace === 'pages.help'
        ? translateFromCatalog(namespace)
        : (key: string) => key,
  };
});

vi.mock('@genfeedai/agent', () => ({
  AgentApiService: class AgentApiService {},
  useAgentChatStore: <T,>(selector: (store: MockAgentStoreState) => T) =>
    useMockAgentChatStore(selector),
  useAgentPageContext: vi.fn(),
}));

vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useHasNoAssignedBrand: () => false }),
);

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-123',
    brands: [{ id: 'brand-123', label: 'Brand', slug: 'brand-123' }],
    isBrandScopeResolved: true,
    organizationId: 'org-123',
    selectedBrand: { id: 'brand-123', label: 'Brand', slug: 'brand-123' },
    settings: { moduleOverrides: {}, subscriptionTier: 'scale' },
    settingsLoading: false,
  }),
}));

vi.mock('@contexts/ui/asset-selection.context', () => ({
  useAssetSelection: () => ({ selectedIngredient: null }),
}));

vi.mock('@contexts/ui/agent-dock-context', () => ({
  AgentDockProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@contexts/ui/context-sidebar-context', () => ({
  ContextSidebarProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('@/components/side-panel/side-panel.context', () => ({
  SidePanelProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useSidePanel: () => null,
}));

vi.mock('@contexts/features/command-palette.provider', () => ({
  CommandPaletteProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('@/providers/protected-providers/protected-providers', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@/components/shell/installed-apps.provider', () => ({
  InstalledAppsProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('@/components/shell/rail-preferences.provider', () => ({
  RailPreferencesProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('@/components/workspace-shell/agent-thread-directory.provider', () => ({
  AgentThreadDirectoryProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('@/components/shell/app-sidebar/AppProtectedSidebar', () => ({
  default: ({ moduleMenu }: { moduleMenu?: ReactNode }) => <>{moduleMenu}</>,
}));

vi.mock('@/components/guards/onboarding/OnboardingGuard', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('./asset-gate-guard', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@/components/analytics/AnalyticsOrganizationSync', () => ({
  default: () => null,
}));

vi.mock('@/features/streaks/components/StreakNotificationsBridge', () => ({
  default: () => null,
}));

vi.mock(
  '@/components/command-palette/command-palette-initializer/CommandPaletteInitializer',
  () => ({
    CommandPaletteInitializer: () => null,
  }),
);

vi.mock(
  '@/components/command-palette/page-commands-bridge/PageCommandsBridge',
  () => ({
    PageCommandsBridge: ({ children }: { children: ReactNode }) => (
      <>{children}</>
    ),
  }),
);

vi.mock(
  '@/features/settings/search/use-settings-commands-registration',
  () => ({
    useSettingsCommandsRegistration: vi.fn(),
  }),
);

vi.mock(
  '@/hooks/commands/use-agent-thread-commands/use-agent-thread-commands',
  () => ({
    useAgentThreadCommands: ({ threads }: { threads: MockThread[] }) => {
      state.latestRegisteredThreads = threads;
    },
  }),
);

vi.mock('./GlobalTaskComposer', () => ({ default: () => null }));
vi.mock('./impersonation-banner', () => ({ default: () => null }));
vi.mock('@/components/banners/production-data/ProductionDataBanner', () => ({
  default: () => null,
}));
vi.mock('@/components/shell/AppProtectedTopbar', () => ({
  default: () => null,
}));
vi.mock('@/components/shell/menus/AppSidebar', () => ({
  default: ({ items }: { items: { href?: string }[] }) => {
    state.latestSidebarHrefs = items
      .map((item) => item.href)
      .filter((href): href is string => Boolean(href));
    return <nav data-testid="sidebar" />;
  },
}));
vi.mock('@/components/layouts/app/AppLayout', () => ({
  default: (props: {
    breadcrumb?: { leafLabel?: string; rootLabel?: string };
    children?: ReactNode;
    menuComponent?: ReactNode;
  }) => {
    state.layoutRenders += 1;
    return (
      <div
        data-breadcrumb-leaf={props.breadcrumb?.leafLabel ?? ''}
        data-renders={state.layoutRenders}
        data-testid="app-layout"
      >
        {props.menuComponent}
        {props.children}
      </div>
    );
  },
}));

vi.mock('@/hooks/useOptionalAuth', () => ({
  useOptionalAuth: () => ({
    getToken: vi.fn().mockResolvedValue('token'),
    isLoaded: true,
    isSignedIn: true,
  }),
}));

vi.mock('@/hooks/auth/use-user-role', () => ({
  useUserRole: () => 'owner',
}));

vi.mock('@/hooks/feature-flags/provider', () => ({
  useFeatureFlagContext: () => ({ flags: {} }),
}));

vi.mock(
  '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context',
  () => ({
    useDesktopRuntimeContext: () => ({ context: null, status: 'web' }),
  }),
);

vi.mock('next/dynamic', () => ({
  default: () =>
    function DynamicStub({ children }: { children?: ReactNode }) {
      return <>{children}</>;
    },
}));

import AppProtectedLayout from './app-protected-layout';

function render(ui: ReactElement) {
  return renderWithoutQueryClient(ui, { wrapper: queryClientWrapper() });
}

function LibraryPageBody() {
  state.bodyRenders += 1;
  return (
    <div data-renders={state.bodyRenders} data-testid="page-body">
      Library
    </div>
  );
}

describe('protected shell subscription isolation', () => {
  beforeEach(() => {
    state.pathname = '/org-123/brand-123/library/assets';
    state.layoutRenders = 0;
    state.bodyRenders = 0;
    state.latestSidebarHrefs = [];
    state.latestRegisteredThreads = [];
    currentSearch = '';
    useMockAgentChatStore.setState({ activeThreadId: null, threads: [] });
    vi.clearAllMocks();
  });

  afterEach(() => {
    searchListeners.clear();
  });

  it('does not re-render AppLayout when URL query params change, while sidebar preserves task context', () => {
    render(
      <AppProtectedLayout>
        <LibraryPageBody />
      </AppProtectedLayout>,
    );

    const layoutRendersAfterMount = Number(
      screen.getByTestId('app-layout').getAttribute('data-renders'),
    );
    const bodyRendersAfterMount = Number(
      screen.getByTestId('page-body').getAttribute('data-renders'),
    );

    act(() => {
      setSearchParams('type=image&sort=newest');
    });

    expect(state.layoutRenders).toBe(layoutRendersAfterMount);
    expect(state.bodyRenders).toBe(bodyRendersAfterMount);

    act(() => {
      setSearchParams('type=video&taskId=task-42&taskSource=workspace');
    });

    // Shell root and page body still never re-rendered on query changes.
    expect(state.layoutRenders).toBe(layoutRendersAfterMount);
    expect(state.bodyRenders).toBe(bodyRendersAfterMount);
    // Sidebar leaf updated its menu hrefs with the preserved task context.
    expect(state.latestSidebarHrefs.length).toBeGreaterThan(0);
    expect(
      state.latestSidebarHrefs.every((href) =>
        href.includes('taskId=task-42&taskSource=workspace'),
      ),
    ).toBe(true);
  });

  it('does not re-render AppLayout when agent threads stream on a non-agent route', () => {
    render(
      <AppProtectedLayout>
        <LibraryPageBody />
      </AppProtectedLayout>,
    );

    const layoutRendersAfterMount = state.layoutRenders;
    const bodyRendersAfterMount = state.bodyRenders;

    act(() => {
      useMockAgentChatStore.setState({
        activeThreadId: 'thread-1',
        threads: [
          {
            id: 'thread-1',
            lastMessage: 'Streaming chunk 1...',
            title: 'Launch plan',
          },
        ],
      });
    });

    act(() => {
      useMockAgentChatStore.setState({
        threads: [
          {
            id: 'thread-1',
            lastMessage: 'Streaming chunk 2...',
            title: 'Launch plan',
          },
        ],
      });
    });

    expect(state.layoutRenders).toBe(layoutRendersAfterMount);
    expect(state.bodyRenders).toBe(bodyRendersAfterMount);
    // Command bridge leaf still received the latest thread list.
    expect(state.latestRegisteredThreads).toEqual([
      expect.objectContaining({
        id: 'thread-1',
        lastMessage: 'Streaming chunk 2...',
      }),
    ]);
  });

  it('only updates the agent breadcrumb when the active thread title changes, ignoring message streaming', () => {
    state.pathname = '/org-123/~/agent/thread-1';
    useMockAgentChatStore.setState({
      activeThreadId: 'thread-1',
      threads: [
        { id: 'thread-1', lastMessage: 'Hello', title: 'Initial Title' },
      ],
    });

    render(
      <AppProtectedLayout>
        <div>Agent chat</div>
      </AppProtectedLayout>,
    );

    expect(
      screen.getByTestId('app-layout').getAttribute('data-breadcrumb-leaf'),
    ).toBe('Initial Title');

    const rendersBeforeStreaming = state.layoutRenders;

    // Stream tokens into the active thread and add an unrelated thread: title is unchanged.
    act(() => {
      useMockAgentChatStore.setState({
        threads: [
          {
            id: 'thread-1',
            lastMessage: 'Hello world — streaming token 42',
            title: 'Initial Title',
          },
          { id: 'thread-2', lastMessage: 'Other', title: 'Other Thread' },
        ],
      });
    });

    expect(state.layoutRenders).toBe(rendersBeforeStreaming);

    // Renaming the active thread updates the breadcrumb leaf.
    act(() => {
      useMockAgentChatStore.setState({
        threads: [
          {
            id: 'thread-1',
            lastMessage: 'Hello world — streaming token 42',
            title: 'Renamed Thread',
          },
          { id: 'thread-2', lastMessage: 'Other', title: 'Other Thread' },
        ],
      });
    });

    expect(
      screen.getByTestId('app-layout').getAttribute('data-breadcrumb-leaf'),
    ).toBe('Renamed Thread');
  });
});
