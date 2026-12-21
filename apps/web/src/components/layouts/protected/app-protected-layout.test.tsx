import { queryClientWrapper } from '@app-tests/query-client.harness';
import { useRegisterBreadcrumbLeaf } from '@contexts/ui/breadcrumb-leaf-context';
import { useAgentPageContext } from '@genfeedai/agent';
import { MemberRole } from '@genfeedai/contracts';
import type { IDesktopRuntimeContext } from '@genfeedai/contracts/desktop';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import type { DesktopRuntimeSnapshot } from '@genfeedai/services/core/desktop-runtime.service';
import type { ProtectedBootstrapData } from '@props/layout/protected-bootstrap.props';
import {
  fireEvent,
  renderHook,
  render as renderWithoutQueryClient,
  screen,
} from '@testing-library/react';
import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useConsentSlotStore } from '@/components/consent/consent-slot.store';
import { useUserRole } from '@/hooks/auth/use-user-role';
import AppProtectedLayoutSidebar from './AppProtectedLayoutSidebar';
import AppProtectedLayout from './app-protected-layout';
import { useAppProtectedLayout } from './useAppProtectedLayout';

const SIDEBAR_TRANSLATIONS: Record<string, string> = {
  search: 'Search',
  workspace: 'Workspace',
};

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) =>
      namespace === 'pages.organizationLanding' || namespace === 'common.menu'
        ? translateFromCatalog(namespace)
        : (key: string) => SIDEBAR_TRANSLATIONS[key] ?? key,
  };
});

const {
  appLayoutSpy,
  appSidebarSpy,
  agentThreadListSpy,
  captureAnalyticsPageviewSpy,
  commandPaletteOpenSpy,
  clearAnalyticsOrganizationSpy,
  dispatchOpenTaskComposerSpy,
  identifyAnalyticsOrganizationSpy,
  identifyAnalyticsUserSpy,
  shellState,
  onboardingGuardSpy,
  protectedProvidersSpy,
  resetAnalyticsSpy,
  universalShellSpy,
} = vi.hoisted(() => ({
  agentThreadListSpy: vi.fn(),
  appLayoutSpy: vi.fn(),
  appSidebarSpy: vi.fn(),
  captureAnalyticsPageviewSpy: vi.fn(),
  commandPaletteOpenSpy: vi.fn(),
  clearAnalyticsOrganizationSpy: vi.fn(),
  dispatchOpenTaskComposerSpy: vi.fn(),
  identifyAnalyticsOrganizationSpy: vi.fn(),
  identifyAnalyticsUserSpy: vi.fn(),
  shellState: {
    isAuthLoaded: true,
    isShellThrowing: false,
    isSignedIn: undefined as boolean | undefined,
  },
  onboardingGuardSpy: vi.fn(),
  protectedProvidersSpy: vi.fn(),
  resetAnalyticsSpy: vi.fn(),
  universalShellSpy: vi.fn(),
}));

const mockCreditsBilling = vi.hoisted(() => ({ value: true }));
const mockAgentStore = vi.hoisted(() => ({
  activeThreadId: null as string | null,
  threads: [] as { id: string; title?: string }[],
}));

// Every real Studio app is a single page, and a one-item nav is dropped, so a
// test opts an app into a second page here to exercise the Studio nav column.
const mockStudioNav = vi.hoisted(() => ({
  appsWithSecondPage: new Set<string>(),
}));
const mockPathname = vi.hoisted(() => ({
  value: '/workspace',
}));

const mockBrandState = vi.hoisted(() => ({
  brandId: 'brand-123',
  organizationId: 'org-123',
  settingsLoading: false,
  settings: {
    subscriptionTier: 'scale',
    hasOrganizationBilling: false,
    moduleOverrides: {},
  } as Record<string, unknown>,
}));

const mockRouteParams = vi.hoisted(() => ({
  brandSlug: 'brand-123' as string | undefined,
  orgSlug: 'org-123' as string | undefined,
}));
const originalLocation = window.location;

// Stable router instance (matches Next's real App Router, which returns the
// same object across renders). A fresh `push` per render would cascade through
// the hook's `useCallback` deps and remount the conversation subtree each
// render — turning the chat sidebar into an infinite mount loop.
const mockRouter = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('@genfeedai/auth-client/react', () => ({
  useAuth: () => ({
    getToken: vi.fn().mockResolvedValue('token'),
  }),
}));

vi.mock('@/hooks/auth/use-auth-user', () => ({
  useAuthUser: () => ({
    isLoaded: true,
    user: {
      id: 'user-123',
      primaryEmailAddress: { emailAddress: 'user@example.com' },
    },
  }),
}));

vi.mock('@/components/command-palette/command-palette/CommandPalette', () => ({
  CommandPalette: () => <div data-testid="command-palette" />,
}));

vi.mock(
  '@/components/command-palette/command-palette-initializer/CommandPaletteInitializer',
  () => ({
    CommandPaletteInitializer: () => null,
  }),
);

// Isolated the same way as CommandPaletteInitializer above: this suite has no
// RoutedOrganizationProvider ancestor (that lives above AppProtectedLayout in
// ProtectedLayoutClient), and the settings-commands hook is exercised on its
// own in use-settings-commands-registration.test.ts.
const settingsRegistrationSpy = vi.hoisted(() => vi.fn());
vi.mock(
  '@/features/settings/search/use-settings-commands-registration',
  () => ({
    useSettingsCommandsRegistration: settingsRegistrationSpy,
  }),
);

vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/library/library-sidebar-nav',
  () => ({
    default: () => <div data-testid="library-sidebar-nav">Library nav</div>,
  }),
);

vi.mock('@/components/layouts/app/AppLayout', () => ({
  default: ({
    bannerComponent,
    children,
    menuComponent,
    renderBody,
    ...props
  }: {
    bannerComponent?: ReactNode;
    children: ReactNode;
    menuComponent?: ReactNode;
    renderBody?: () => ReactNode;
  }) => {
    appLayoutSpy({ bannerComponent, ...props });
    return (
      <div data-testid="app-layout">
        {/* The copy the shell hands the mobile drawer, with an onClose: the
            one that keeps the quick-action rows. The desktop copy has none,
            they sit in the strip above it. */}
        {isValidElement(menuComponent)
          ? cloneElement(
              menuComponent as ReactElement<{ onClose?: () => void }>,
              { onClose: () => undefined },
            )
          : null}
        {bannerComponent}
        {children}
      </div>
    );
  },
}));

vi.mock('@/components/workspace-shell/agent-thread-directory.provider', () => ({
  AgentThreadDirectoryProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

// The app's sidebar has its own suite; here it only shows what the layout hands
// it: the open page's own menu, or nothing (then it lists the threads).
vi.mock('@/components/shell/app-sidebar/AppProtectedSidebar', () => ({
  default: ({
    moduleMenu,
    ...props
  }: {
    collapsedSidebarWidth?: number;
    isAdminRoute: boolean;
    moduleMenu?: ReactNode;
    onClose?: () => void;
  }) => {
    return (
      <nav data-testid="protected-sidebar">
        {isValidElement(moduleMenu)
          ? cloneElement(moduleMenu as ReactElement<{ onClose?: () => void }>, {
              onClose: props.onClose,
            })
          : null}
      </nav>
    );
  },
}));

vi.mock('@/components/shell/menus/AppSidebar', () => ({
  default: (props: {
    conversationActions?: ReactNode;
    collapsedSidebarWidth?: number;
    isCollapsed?: boolean;
    items?: { href: string; hrefScope?: string; label: string }[];
    mobileSidebarWidth?: number;
    headerSlot?: ReactNode;
    primaryAction?:
      | { href: string; label: string }
      | { onClick: () => void; label: string };
    secondaryItems?: { href: string; label: string }[];
    renderBody?: () => ReactNode;
    renderAfterNavigation?: () => ReactNode;
    renderTopSlot?: () => ReactNode;
    sectionLabel?: string;
    showPrimaryItems?: boolean;
    sidebarWidth?: number;
    backHref?: string;
    backLabel?: string;
  }) => {
    appSidebarSpy(props);
    return (
      <div data-testid="app-sidebar">
        {props.headerSlot ? (
          <div data-testid="app-sidebar-header-slot">{props.headerSlot}</div>
        ) : null}
        {props.renderTopSlot ? props.renderTopSlot() : null}
        {props.renderBody ? props.renderBody() : null}
        {props.conversationActions ? (
          <div data-testid="conversation-actions-slot">
            {props.conversationActions}
          </div>
        ) : null}
        {props.renderAfterNavigation ? props.renderAfterNavigation() : null}
      </div>
    );
  },
}));

vi.mock('@/features/streaks/components/StreakNotificationsBridge', () => ({
  default: () => <div data-testid="streak-notifications-bridge" />,
}));

vi.mock(
  '@/features/ingredients/components/topbars/shared/TopbarShared',
  () => ({
    default: () => <div data-testid="topbar-shared" />,
  }),
);

vi.mock(
  '@/components/menus/sidebar-search-trigger/SidebarSearchTrigger',
  () => ({
    default: () => (
      <button
        type="button"
        data-testid="sidebar-search-trigger"
        aria-label="Search"
        onClick={commandPaletteOpenSpy}
      >
        Search
      </button>
    ),
  }),
);

vi.mock('@/components/menus/switchers/MenuBrandSwitcher', () => ({
  default: ({ variant }: { variant?: string }) => (
    <div data-testid="sidebar-brand-switcher">{variant}</div>
  ),
}));

vi.mock(
  '@/components/menus/organization-switcher/OrganizationSwitcher',
  () => ({
    default: ({ subscriptionTier }: { subscriptionTier?: string | null }) => (
      <div
        data-testid="organization-switcher"
        data-subscription-tier={subscriptionTier ?? ''}
      />
    ),
  }),
);

vi.mock('@/config/menu-items.config', () => ({
  APP_MENU_ITEMS: [{ href: '/workspace', label: 'Workspace' }],
  APP_SECONDARY_MENU_ITEMS: [
    { href: '/workspace/activity', label: 'Activity' },
  ],
  getAppSecondaryMenuItems: (brandSlug?: string | null) =>
    brandSlug
      ? [
          { href: '/workspace/activity', label: 'Activity' },
          { href: '/settings', hrefScope: 'brand', label: 'Settings' },
        ]
      : [{ href: '/workspace/activity', label: 'Activity' }],
  PUBLISHING_INSERT_AFTER_LABEL: 'Posts',
}));

vi.mock('@/config/studio-menu-items.config', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/config/studio-menu-items.config')>();
  const menuItems = {} as Record<
    string,
    typeof actual.STUDIO_APP_MENU_ITEMS.storyboard
  >;
  for (const appId of actual.STUDIO_APP_IDS) {
    Object.defineProperty(menuItems, appId, {
      enumerable: true,
      get: () => {
        const [firstPage] = actual.STUDIO_APP_MENU_ITEMS[appId];
        return mockStudioNav.appsWithSecondPage.has(appId)
          ? [
              firstPage,
              {
                ...firstPage,
                href: `${firstPage.href}/archive`,
                label: 'Archive',
                matchPaths: [`${firstPage.href}/archive`],
              },
            ]
          : actual.STUDIO_APP_MENU_ITEMS[appId];
      },
    });
  }
  return { ...actual, STUDIO_APP_MENU_ITEMS: menuItems };
});

vi.mock('@/config/discovery-menu-items.config', () => ({
  DISCOVERY_MENU_ITEMS: [
    { href: '/discovery/feed', label: 'Overview' },
    { href: '/discovery/feed?source=following', label: 'Following' },
    { href: '/discovery/ads', label: 'Ads' },
  ],
}));

vi.mock('@contexts/features/command-palette.provider', () => ({
  CommandPaletteProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: mockBrandState.brandId,
    isBrandScopeResolved: true,
    organizationId: mockBrandState.organizationId,
    brands: [
      {
        id: mockBrandState.brandId,
        label: 'Moonrise Studio',
        organization: { id: 'org-123', slug: 'org-123' },
        slug: 'brand-123',
      },
    ],
    selectedBrand: {
      id: mockBrandState.brandId,
      label: 'Moonrise Studio',
      organization: { id: 'org-123', slug: 'org-123' },
      slug: 'brand-123',
    },
    setBrandId: vi.fn(),
    setOrganizationId: vi.fn(),
    settings: mockBrandState.settings,
    settingsLoading: mockBrandState.settingsLoading,
  }),
}));

vi.mock('@/lib/analytics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/analytics')>();

  return {
    ...actual,
    captureAnalyticsPageview: captureAnalyticsPageviewSpy,
    clearAnalyticsOrganization: clearAnalyticsOrganizationSpy,
    identifyAnalyticsOrganization: identifyAnalyticsOrganizationSpy,
    identifyAnalyticsUser: identifyAnalyticsUserSpy,
    isAnalyticsEnabled: () => true,
    resetAnalytics: resetAnalyticsSpy,
  };
});

vi.mock('@services/core/command-palette.service', () => ({
  CommandPaletteService: {
    executeCommand: vi.fn(),
    getAllCommands: vi.fn(() => []),
    getRecentCommands: vi.fn(() => []),
    registerCommands: vi.fn((commands: { id: string }[]): string[] =>
      commands.map((item) => item.id),
    ),
    searchCommands: vi.fn(() => []),
    unregisterCommands: vi.fn(),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('@/lib/workspace/task-composer-events', () => ({
  OPEN_TASK_COMPOSER_EVENT: 'workspace:open-task-composer',
  consumeOpenTaskComposerRequest: () => false,
  dispatchOpenTaskComposer: dispatchOpenTaskComposerSpy,
}));

vi.mock('@/hooks/ui/use-command-palette/use-command-palette', () => ({
  useCommandPalette: () => ({ open: commandPaletteOpenSpy }),
}));

// Render `next/dynamic` lazy boundaries synchronously (repo-wide test
// convention). The real next/dynamic resolves via React.lazy/Suspense, which —
// once the `@genfeedai/agent` module is warm from an earlier render and the
// boundary is awaited through `findBy*` (waitFor + act) — re-suspends in an
// unbounded loop that exhausts the heap and OOMs the shard worker. Resolving
// the loader's target synchronously by export name removes the async path
// entirely while preserving the rendered stubs and their spies.
vi.mock('next/dynamic', () => ({
  default: (
    loader: () => Promise<unknown>,
    options?: { loading?: () => ReactNode },
  ) => {
    const source = String(loader);

    if (source.includes('AgentThreadList')) {
      return function LazyAgentThreadListStub(props: {
        resolveThreadHref?: (thread: {
          brandId?: string | null;
          id: string;
        }) => string;
        searchAction?: ReactNode;
        showTitle?: boolean;
      }) {
        agentThreadListSpy(props);
        // Header actions are owned by the list itself (no parent lift) so
        // nav-panel identity stays stable across thread switches.
        return (
          <div data-testid="agent-thread-list">
            {props.showTitle ? <span>Conversations</span> : null}
            <button type="button">Conversation header action</button>
            {props.searchAction}
          </div>
        );
      };
    }

    if (source.includes('UniversalWorkspaceShell')) {
      return function LazyUniversalWorkspaceShellStub({
        children,
      }: {
        children: ReactNode;
      }) {
        universalShellSpy();
        if (shellState.isShellThrowing) {
          throw new Error('workspace shell render failed');
        }
        return <div data-testid="universal-workspace-shell">{children}</div>;
      };
    }

    if (source.includes('CommandPalette')) {
      return function LazyCommandPaletteStub() {
        return <div data-testid="command-palette" />;
      };
    }

    if (source.includes('library-sidebar-nav')) {
      return function LazyLibrarySidebarNavStub() {
        return <div data-testid="library-sidebar-nav">Library nav</div>;
      };
    }

    if (source.includes('IngredientSidebarPanel')) {
      return function LazyIngredientSidebarPanelStub() {
        return <div data-testid="ingredient-sidebar-panel" />;
      };
    }

    return options?.loading ?? (() => null);
  },
}));

vi.mock('@genfeedai/agent', () => ({
  AgentApiService: class AgentApiService {},
  useAgentChatStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      activeThreadId: mockAgentStore.activeThreadId,
      threads: mockAgentStore.threads,
    }),
  useAgentPageContext: vi.fn(),
}));

vi.mock('@/hooks/useOptionalAuth', () => ({
  useOptionalAuth: () => ({
    getToken: vi.fn().mockResolvedValue('token'),
    // Held open by a test that needs the pre-boot window: no auth means no
    // agent API service, which is the only thing that keeps the shell body from
    // mounting.
    isLoaded: shellState.isAuthLoaded,
    isSignedIn: shellState.isSignedIn ?? shellState.isAuthLoaded,
  }),
}));

vi.mock('@/hooks/auth/use-is-super-admin/use-is-super-admin', () => ({
  useIsSuperAdmin: () => false,
}));

vi.mock('@/hooks/auth/use-user-role', () => ({
  useUserRole: vi.fn(() => 'user'),
}));

vi.mock(
  '@/hooks/commands/use-agent-thread-commands/use-agent-thread-commands',
  () => ({
    useAgentThreadCommands: vi.fn(),
  }),
);

vi.mock('@/hooks/ui/use-menu-items', () => ({
  useMenuItems: () => [{ href: '/workspace', label: 'Workspace' }],
}));

vi.mock('@/providers/protected-providers/protected-providers', () => ({
  default: ({
    children,
    ...props
  }: {
    children: ReactNode;
    includeAssetSelectionProvider?: boolean;
    includeElementsProvider?: boolean;
    includePromptBarProvider?: boolean;
  }) => {
    protectedProvidersSpy(props);
    return <>{children}</>;
  },
}));

vi.mock('@genfeedai/config/license', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/license')>()),
  hasOrganizationBillingHint: () => mockCreditsBilling.value,
}));

vi.mock('@genfeedai/config/deployment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/deployment')>()),
  getClientSurface: () =>
    process.env.NEXT_PUBLIC_DESKTOP_SHELL?.trim() === '1' ? 'desktop' : 'web',
  getDeployment: () => {
    const cloudFlag = process.env.NEXT_PUBLIC_GENFEED_CLOUD?.trim();

    return cloudFlag === '1' || cloudFlag?.toLowerCase() === 'true'
      ? 'cloud'
      : 'self-hosted';
  },
  isDesktopClient: () => process.env.NEXT_PUBLIC_DESKTOP_SHELL?.trim() === '1',
  isSaaS: () => {
    const cloudFlag = process.env.NEXT_PUBLIC_GENFEED_CLOUD?.trim();

    return (
      (cloudFlag === '1' || cloudFlag?.toLowerCase() === 'true') &&
      process.env.NEXT_PUBLIC_DESKTOP_SHELL?.trim() !== '1'
    );
  },
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: {
      admin: 'https://admin.genfeed.ai',
    },
  },
}));

// Mocked so this suite stays hermetic (the real banner reads the Better Auth
// session store); its own behavior is covered in impersonation-banner.test.tsx.
vi.mock('./impersonation-banner', () => ({
  default: () => <div data-testid="impersonation-banner" />,
}));

vi.mock('@/components/guards/onboarding/OnboardingGuard', () => ({
  default: ({ children }: { children: ReactNode }) => {
    onboardingGuardSpy();
    return <>{children}</>;
  },
}));

// AssetGateGuard reads useAccessState/useOrgUrl; this suite mocks ProtectedProviders
// down to bare children (no AccessStateProvider), so pass children through here.
vi.mock('./asset-gate-guard', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('next/navigation', () => ({
  useParams: () => mockRouteParams,
  usePathname: () => mockPathname.value,
  useRouter: () => mockRouter,
  useSearchParams: () => new URLSearchParams(),
}));

function RunTitle({ label }: { readonly label: string }) {
  useRegisterBreadcrumbLeaf('run-1', label);
  return null;
}

/** The shell's installed-apps and rail providers read through React Query. */
function render(ui: ReactElement) {
  return renderWithoutQueryClient(ui, { wrapper: queryClientWrapper() });
}

describe('AppProtectedLayout', () => {
  beforeEach(() => {
    mockCreditsRuntime.mockReturnValue({ status: 'web', context: null });
    mockCreditsBilling.value = true;
    mockStudioNav.appsWithSecondPage.clear();
    vi.mocked(useUserRole).mockReturnValue(MemberRole.USER);
    vi.mocked(useAgentPageContext).mockClear();
    mockPathname.value = '/workspace';
    mockAgentStore.activeThreadId = null;
    mockAgentStore.threads = [];
    shellState.isAuthLoaded = true;
    shellState.isShellThrowing = false;
    shellState.isSignedIn = undefined;
    mockRouter.refresh.mockClear();
    sessionStorage.clear();
    mockBrandState.brandId = 'brand-123';
    mockBrandState.organizationId = 'org-123';
    mockBrandState.settingsLoading = false;
    mockBrandState.settings = {
      subscriptionTier: 'scale',
      hasOrganizationBilling: false,
      moduleOverrides: {},
    };
    mockRouteParams.brandSlug = 'brand-123';
    mockRouteParams.orgSlug = 'org-123';
    appLayoutSpy.mockClear();
    appSidebarSpy.mockClear();
    agentThreadListSpy.mockClear();
    captureAnalyticsPageviewSpy.mockClear();
    commandPaletteOpenSpy.mockClear();
    clearAnalyticsOrganizationSpy.mockClear();
    dispatchOpenTaskComposerSpy.mockClear();
    identifyAnalyticsOrganizationSpy.mockClear();
    identifyAnalyticsUserSpy.mockClear();
    onboardingGuardSpy.mockClear();
    protectedProvidersSpy.mockClear();
    resetAnalyticsSpy.mockClear();
    universalShellSpy.mockClear();
    delete process.env.NEXT_PUBLIC_DESKTOP_SHELL;
    delete process.env.NEXT_PUBLIC_GENFEED_CLOUD;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, hostname: 'localhost' },
      writable: true,
    });

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        clear: vi.fn(),
        getItem: vi.fn().mockReturnValue(null),
        removeItem: vi.fn(),
        setItem: vi.fn(),
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
      writable: true,
    });
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN, MemberRole.USER, null])(
    'syncs the bootstrap role %s above UserProvider',
    (memberRole) => {
      vi.mocked(useUserRole).mockReturnValue(MemberRole.ADMIN);
      const initialBootstrap: ProtectedBootstrapData = {
        accessState: {
          brandId: 'brand-123',
          creditsBalance: 0,
          hasDismissedAssetGate: false,
          hasEverHadCredits: false,
          hasGeneratedFirstAsset: false,
          isOnboardingCompleted: true,
          isSuperAdmin: false,
          memberRole,
          organizationId: 'org-123',
          subscriptionStatus: '',
          subscriptionTier: '',
          userId: 'user-123',
        },
        brandId: 'brand-123',
        brands: [],
        currentUser: null,
        fleetCapabilities: null,
        organizationId: 'org-123',
        settings: null,
        streak: null,
      };

      render(
        <AppProtectedLayout initialBootstrap={initialBootstrap}>
          <div>Page</div>
        </AppProtectedLayout>,
      );

      expect(useAgentPageContext).toHaveBeenLastCalledWith(
        memberRole ?? undefined,
        null,
      );
    },
  );

  it.each([MemberRole.OWNER, null, undefined])(
    'falls back to the context role %s when bootstrap is absent',
    (role) => {
      vi.mocked(useUserRole).mockReturnValue(role);

      render(
        <AppProtectedLayout>
          <div>Page</div>
        </AppProtectedLayout>,
      );

      expect(useAgentPageContext).toHaveBeenLastCalledWith(
        role ?? undefined,
        null,
      );
    },
  );

  it.each(['/admin', '/onboarding/brand'])(
    'registers settings on palette host %s',
    (pathname) => {
      mockPathname.value = pathname;
      render(
        <AppProtectedLayout>
          <div>Protected content</div>
        </AppProtectedLayout>,
      );
      expect(settingsRegistrationSpy).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps a place for the privacy choice in the banner area', () => {
    render(<AppProtectedLayout>Body</AppProtectedLayout>);

    const { slot } = useConsentSlotStore.getState();
    expect(slot).toBeInTheDocument();
    expect(slot?.parentElement).toContainElement(
      screen.getByTestId('impersonation-banner'),
    );
  });

  it('keeps the impersonation banner on every route', () => {
    mockPathname.value = '/storyboard';
    render(<AppProtectedLayout />);
    // The impersonation banner has no route carve-outs: it must survive
    // every route the impersonated session can reach.
    expect(screen.getByTestId('impersonation-banner')).toBeInTheDocument();
  });

  it('wires the permanent workspace shell through the protected app shell', () => {
    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(screen.getByText('Protected content')).toBeInTheDocument();
    // Brand and organization switchers live in the topbar. This mock does
    // not mount that bar.
    expect(screen.queryByTestId('app-sidebar-header-slot')).toBeNull();
    expect(screen.queryByTestId('sidebar-brand-switcher')).toBeNull();
    expect(
      screen.queryByTestId('organization-switcher'),
    ).not.toBeInTheDocument();
    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        bannerComponent: expect.anything(),
      }),
    );
    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        collapsedSidebarWidth: 0,
        currentApp: 'workspace',
        renderTopSlot: expect.any(Function),
        sectionLabel: 'Workspace',
        showPrimaryItems: true,
      }),
    );
    expect(onboardingGuardSpy).toHaveBeenCalled();
    // The conversation is a surface at /agent and an inspector drawer
    // everywhere else — it no longer takes over the workspace nav column.
    expect(screen.queryByTestId('agent-thread-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agent-panel')).not.toBeInTheDocument();
  });

  it('keeps product analytics grouped with the active organization', () => {
    const { rerender } = render(<AppProtectedLayout />);

    expect(identifyAnalyticsOrganizationSpy).toHaveBeenLastCalledWith(
      'org-123',
    );

    mockBrandState.organizationId = 'org-456';
    rerender(<AppProtectedLayout />);

    expect(identifyAnalyticsOrganizationSpy).toHaveBeenLastCalledWith(
      'org-456',
    );
  });

  it('keeps the brand switcher out of the sidebar in SaaS mode', () => {
    process.env.NEXT_PUBLIC_GENFEED_CLOUD = 'true';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(screen.queryByTestId('sidebar-brand-switcher')).toBeNull();
    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.not.objectContaining({ headerSlot: expect.anything() }),
    );
  });

  it('hides the header brand switcher on every flat personal settings page (#4659)', () => {
    mockRouteParams.brandSlug = undefined;
    mockRouteParams.orgSlug = undefined;

    for (const pathname of [
      '/settings',
      '/settings/personal',
      '/settings/notifications',
      '/settings/progress',
      '/settings/help',
      '/settings/about',
    ]) {
      mockPathname.value = pathname;
      appSidebarSpy.mockClear();

      const { unmount } = render(
        <AppProtectedLayout>
          <div>Protected content</div>
        </AppProtectedLayout>,
      );

      expect(
        screen.queryByTestId('sidebar-brand-switcher'),
      ).not.toBeInTheDocument();
      unmount();
    }
  });

  it('hides the header brand switcher on every org-scoped copy of a personal settings page (#4659 review)', () => {
    // Before the fix, scope was derived from route params alone, so any
    // org-scoped page (including these personal-account copies) counted as
    // ORGANIZATION and kept the org switcher — the PRD and ADR both say
    // neither switcher renders on a personal-account page, org-scoped or not.
    mockRouteParams.brandSlug = undefined;
    mockRouteParams.orgSlug = 'acme';

    for (const pathname of [
      '/acme/~/settings/personal',
      '/acme/~/settings/notifications',
      '/acme/~/settings/progress',
      '/acme/~/settings/help',
    ]) {
      mockPathname.value = pathname;
      appSidebarSpy.mockClear();

      const { unmount } = render(
        <AppProtectedLayout>
          <div>Protected content</div>
        </AppProtectedLayout>,
      );

      expect(
        screen.queryByTestId('sidebar-brand-switcher'),
      ).not.toBeInTheDocument();
      unmount();
    }
  });

  it('hides the header brand switcher on organization settings pages', () => {
    mockPathname.value = '/acme/~/settings/general';
    mockRouteParams.brandSlug = undefined;
    mockRouteParams.orgSlug = 'acme';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    // Organization scope has no brand to switch; the organization menu
    // is the switcher there.
    expect(
      screen.queryByTestId('sidebar-brand-switcher'),
    ).not.toBeInTheDocument();
  });

  it('keeps Search as the only workspace quick action on non-conversation routes', () => {
    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'New Task' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /New Thread/ }),
    ).not.toBeInTheDocument();
  });

  it.each(['/agent', '/agent/new', '/agent/thread-123'])(
    'renders no nav column on %s; the Threads panel lives beside the master',
    (pathname) => {
      mockPathname.value = pathname;

      render(
        <AppProtectedLayout>
          <div>Protected content</div>
        </AppProtectedLayout>,
      );

      expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
      expect(appSidebarSpy).not.toHaveBeenCalled();
      expect(
        screen.queryByRole('button', { name: 'New Conversation' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText('Workspace')).not.toBeInTheDocument();
      expect(screen.queryByText('Scheduled')).not.toBeInTheDocument();
      expect(screen.queryByTestId('agent-thread-list')).not.toBeInTheDocument();
      expect(agentThreadListSpy).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['/org-123/~/agent/thread-123', true],
    ['/org-123/brand-123/playground', true],
    ['/org-123/brand-123/publishing/posts', true],
    ['/org-123/~/workspace/tasks', true],
    ['/admin/overview', false],
  ])('locks %s to the screen height: %s', (pathname, isLocked) => {
    mockPathname.value = pathname;

    render(<AppProtectedLayout />);

    expect(appLayoutSpy.mock.lastCall?.[0]).toMatchObject({
      lockViewportHeight: isLocked,
    });
  });

  it('keeps the global new-task shortcut available in the agent-first shell', () => {
    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    fireEvent.keyDown(window, {
      key: 'n',
      metaKey: true,
      shiftKey: true,
    });

    expect(dispatchOpenTaskComposerSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps the permanent topbar and sidebar on Studio routes', () => {
    mockPathname.value = '/storyboard';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        bannerComponent: expect.anything(),
        hasShellChrome: true,
        topbarComponent: expect.any(Function),
      }),
    );
  });

  it('mounts the universal shell around canonical Studio content', () => {
    mockPathname.value = '/org-123/brand-123/storyboard';

    render(
      <AppProtectedLayout>
        <div>Canonical studio content</div>
      </AppProtectedLayout>,
    );

    expect(screen.getByTestId('universal-workspace-shell')).toBeInTheDocument();
    expect(screen.getByText('Canonical studio content')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-thread-list')).not.toBeInTheDocument();
    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({ isWorkspaceShell: true }),
    );
    // Storyboard is a single-page app: no menu of its own, the threads stay.
    expect(appSidebarSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
  });

  it('keeps render failures inside the protected shell error boundary', () => {
    shellState.isShellThrowing = true;
    mockPathname.value = '/org-123/brand-123/storyboard';
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    const view = render(
      <AppProtectedLayout>
        <div>Canonical studio content</div>
      </AppProtectedLayout>,
    );

    expect(
      screen.queryByText('Canonical studio content'),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('agent-panel')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('universal-workspace-shell'),
    ).not.toBeInTheDocument();
    const shellAttemptsAfterFailure = universalShellSpy.mock.calls.length;
    shellState.isShellThrowing = false;
    view.unmount();
    render(
      <AppProtectedLayout>
        <div>Canonical studio content</div>
      </AppProtectedLayout>,
    );

    expect(screen.queryByTestId('agent-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('universal-workspace-shell')).toBeInTheDocument();
    expect(universalShellSpy.mock.calls.length).toBeGreaterThan(
      shellAttemptsAfterFailure,
    );
    consoleError.mockRestore();
  });

  it('keeps shared shell chrome on standard agent workspace routes', async () => {
    mockPathname.value = '/agent/new';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        bannerComponent: expect.anything(),
        hasShellChrome: true,
        topbarComponent: expect.any(Function),
      }),
    );
    expect(screen.queryByTestId('agent-thread-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agent-panel')).not.toBeInTheDocument();
  });

  it('marks the focused agent route as the Agent app', async () => {
    mockPathname.value = '/agent/new';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(screen.queryByTestId('agent-thread-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agent-panel')).not.toBeInTheDocument();
    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        currentApp: 'agent',
      }),
    );
  });

  it.each([
    ['/workspace', 'Workspace'],
    ['/storyboard', 'Storyboard'],
    ['/library/assets?type=image', 'Assets'],
    ['/discovery/feed', 'Overview'],
    ['/analytics', 'Overview'],
    ['/automation/runs', 'Runs'],
    ['/admin', 'Overview'],
  ])(
    'feeds the active surface navigation to breadcrumbs on %s',
    (pathname, expectedLabel) => {
      mockPathname.value = pathname;

      render(
        <AppProtectedLayout>
          <div>Protected content</div>
        </AppProtectedLayout>,
      );

      const layoutProps = appLayoutSpy.mock.lastCall?.[0] as {
        menuItems?: { label: string }[];
      };
      expect(layoutProps.menuItems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: expectedLabel }),
        ]),
      );
    },
  );

  it.each<
    [
      pathname: string,
      rootLabel: string,
      leafLabel: string,
      parent?: { parentHref: string; parentLabel: string; rootHref?: string },
    ]
  >([
    ['/org-123/brand-123/discovery/ads', 'Discovery', 'Ads'],
    ['/org-123/brand-123/library', 'Library', 'Overview'],
    ['/org-123/brand-123/library/assets?type=video', 'Library', 'Assets'],
    ['/org-123/brand-123/clipper', 'Clipper', 'Projects'],
    ['/org-123/brand-123/discovery/trends', 'Discovery', 'Trends'],
    [
      '/org-123/brand-123/discovery/trends/trend-1',
      'Discovery',
      'Trend Detail',
      { parentHref: '/discovery/trends', parentLabel: 'Trends' },
    ],
    ['/org-123/brand-123/automation/workflows', 'Automation', 'Workflows'],
    [
      '/org-123/brand-123/automation/workflows/new',
      'Automation',
      'New Workflow',
      {
        parentHref: '/automation/workflows',
        parentLabel: 'Workflows',
        rootHref: '/automation/overview',
      },
    ],
    [
      '/org-123/brand-123/automation/workflows/wf-1',
      'Automation',
      'Workflow',
      {
        parentHref: '/automation/workflows',
        parentLabel: 'Workflows',
        rootHref: '/automation/overview',
      },
    ],
    [
      '/org-123/brand-123/automation/content-runs',
      'Automation',
      'Content Runs',
    ],
    [
      '/org-123/brand-123/automation/content-runs/run-1',
      'Automation',
      'Content Run',
      { parentHref: '/automation/content-runs', parentLabel: 'Content Runs' },
    ],
    [
      '/org-123/brand-123/automation/campaigns/campaign-1',
      'Automation',
      'Program',
      { parentHref: '/automation/campaigns', parentLabel: 'Programs' },
    ],
  ])(
    'feeds canonical root and leaf breadcrumb metadata on %s',
    (pathname, rootLabel, leafLabel, parent) => {
      mockPathname.value = pathname;

      render(
        <AppProtectedLayout>
          <div>Protected content</div>
        </AppProtectedLayout>,
      );

      const layoutProps = appLayoutSpy.mock.lastCall?.[0] as {
        breadcrumb?: { leafLabel: string; rootLabel: string };
      };
      expect(layoutProps.breadcrumb).toEqual({
        leafLabel,
        rootLabel,
        ...parent,
      });
    },
  );

  describe('master thread breadcrumb', () => {
    it.each([
      ['/org-123/~/agent', 'Weekly launch plan'],
      ['/org-123/~/agent/new', 'New Conversation'],
    ])('shows the leaf for %s', (pathname, leafLabel) => {
      mockPathname.value = pathname;
      mockAgentStore.activeThreadId = 'master-1';
      mockAgentStore.threads = [
        { id: 'master-1', title: 'Weekly launch plan' },
      ];

      render(
        <AppProtectedLayout>
          <div>Protected content</div>
        </AppProtectedLayout>,
      );

      const layoutProps = appLayoutSpy.mock.lastCall?.[0] as {
        breadcrumb?: { leafLabel: string };
      };
      expect(layoutProps.breadcrumb?.leafLabel).toBe(leafLabel);
    });
  });

  describe('run breadcrumb', () => {
    it('shows the workflow name the automation run page publishes as the leaf', () => {
      mockPathname.value = '/org-123/brand-123/automation/runs/run-1';

      render(
        <AppProtectedLayout>
          <RunTitle label="Daily digest" />
        </AppProtectedLayout>,
      );

      const layoutProps = appLayoutSpy.mock.lastCall?.[0] as {
        breadcrumb?: { leafLabel: string };
      };
      expect(layoutProps.breadcrumb?.leafLabel).toBe('Daily digest');
    });

    it('shows the run title the page publishes as the leaf', () => {
      mockPathname.value = '/org-123/brand-123/storyboard/run-1';

      render(
        <AppProtectedLayout>
          <RunTitle label="The Founder Story" />
        </AppProtectedLayout>,
      );

      const layoutProps = appLayoutSpy.mock.lastCall?.[0] as {
        breadcrumb?: { leafLabel: string };
      };
      expect(layoutProps.breadcrumb?.leafLabel).toBe('The Founder Story');
    });

    it('keeps the registry leaf when the published title belongs to another run', () => {
      mockPathname.value = '/org-123/brand-123/storyboard/run-2';

      render(
        <AppProtectedLayout>
          <RunTitle label="The Founder Story" />
        </AppProtectedLayout>,
      );

      const layoutProps = appLayoutSpy.mock.lastCall?.[0] as {
        breadcrumb?: { leafLabel: string };
      };
      expect(layoutProps.breadcrumb?.leafLabel).toBe('Run');
    });
  });

  it.each([
    '/org-123/brand-123/automation/workflows/new',
    '/org-123/brand-123/automation/workflows/wf-123',
  ])('keeps the Automation menu on workflow canvas route %s', (pathname) => {
    mockPathname.value = pathname;

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(screen.getByTestId('app-sidebar')).toBeInTheDocument();
    expect(appSidebarSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        currentApp: 'automation',
        sectionLabel: 'Automation',
      }),
    );
    expect(
      screen.queryByTestId('streak-notifications-bridge'),
    ).not.toBeInTheDocument();
  });

  it.each([
    '/org-123/brand-123/platforms/tiktok',
    '/org-123/brand-123/connectors',
    '/org-123/~/connectors',
    '/org-123/~/connect/social',
    '/org-123/~/apps',
    '/support/someone',
  ])('keeps the threads on %s, which belongs to no app', (pathname) => {
    mockPathname.value = pathname;

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
  });

  it.each([
    '/org-123/brand-123/workspace/overview',
    '/org-123/~/workspace/tasks',
    '/org-123/~/settings/general',
  ])('keeps the module menu on %s', (pathname) => {
    mockPathname.value = pathname;

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(screen.getByTestId('app-sidebar')).toBeInTheDocument();
  });

  it('does not refresh the route when the shell mounts already signed in', () => {
    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(mockRouter.refresh).not.toHaveBeenCalled();
  });

  it('does not refresh the route when auth finishes loading after mount', () => {
    shellState.isAuthLoaded = false;
    const { rerender } = render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    shellState.isAuthLoaded = true;
    rerender(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(mockRouter.refresh).not.toHaveBeenCalled();
  });

  it('refreshes the route once after a signed-out session signs in', () => {
    shellState.isSignedIn = false;
    const { rerender } = render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    shellState.isSignedIn = true;
    rerender(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the topbar frame on a canvas route while the shell body is still booting', () => {
    // No auth yet means no agent API service, so the shell body cannot mount.
    // Canvas routes add no menu to the sidebar, while the application keeps the
    // shared topbar visible during this boot window.
    shellState.isAuthLoaded = false;
    mockPathname.value = '/org-123/brand-123/editor/project-1';

    render(
      <AppProtectedLayout>
        <div>Editor canvas</div>
      </AppProtectedLayout>,
    );

    expect(
      screen.queryByTestId('universal-workspace-shell'),
    ).not.toBeInTheDocument();
    // The frame that has to survive the booting window is the layout, its
    // topbar, and the sidebar (the only way to switch pages).
    expect(screen.getByTestId('app-layout')).toBeInTheDocument();
    expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        isWorkspaceShell: false,
        hasShellChrome: true,
        topbarComponent: expect.any(Function),
      }),
    );
  });

  it('disables prompt bar and elements providers on workspace home routes', () => {
    mockPathname.value = '/workspace';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(protectedProvidersSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        includeApiStatusCheck: false,
        includeElementsProvider: false,
        includePromptBarProvider: false,
      }),
    );
  });

  it('uses the workspace navigation on the Workspace surface', () => {
    mockPathname.value = '/workspace';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        currentApp: 'workspace',
        items: expect.arrayContaining([
          expect.objectContaining({ href: '/workspace', label: 'Workspace' }),
        ]),
        sectionLabel: 'Workspace',
        showPrimaryItems: true,
      }),
    );
    expect(screen.queryByTestId('agent-thread-list')).not.toBeInTheDocument();
  });

  it('gives Messages a module-owned navigation panel for its mailbox list', () => {
    mockPathname.value = '/org-123/brand-123/messages';

    render(
      <AppProtectedLayout>
        <div>Messages canvas</div>
      </AppProtectedLayout>,
    );

    expect(screen.getByTestId('messages-nav-panel')).toBeInTheDocument();
    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        currentApp: 'messages',
        sectionLabel: undefined,
      }),
    );
    // Messages has no menu rows: the search bar and thread list are the nav.
    const lastSidebarProps = appSidebarSpy.mock.lastCall?.[0];
    expect(lastSidebarProps).toEqual(
      expect.objectContaining({
        renderBody: expect.any(Function),
        showPrimaryItems: true,
      }),
    );
    expect(
      lastSidebarProps?.items.filter((item: MenuItemConfig) => item.isPrimary),
    ).toEqual([]);
    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument();
  });

  it('keeps the main menu on Messages pages that have no menu of their own', () => {
    mockPathname.value = '/org-123/brand-123/messages/outreach';

    render(
      <AppProtectedLayout>
        <div>Outreach canvas</div>
      </AppProtectedLayout>,
    );

    expect(screen.queryByTestId('messages-nav-panel')).not.toBeInTheDocument();
    const menu = appSidebarSpy.mock.lastCall?.[0];
    expect(menu?.sectionLabel).not.toBe('Messages');
  });

  it('hands the nav column to the Library actions and folders panel', () => {
    mockPathname.value = '/org-123/brand-123/library/assets';

    render(
      <AppProtectedLayout>
        <div>Library canvas</div>
      </AppProtectedLayout>,
    );

    expect(screen.getByTestId('library-nav-panel')).toBeInTheDocument();
    expect(screen.getByTestId('library-sidebar-nav')).toBeInTheDocument();
    expect(screen.getByText('Library nav')).toBeInTheDocument();
    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        currentApp: 'library',
        renderBody: expect.any(Function),
        sectionLabel: 'Library',
        showPrimaryItems: true,
      }),
    );
  });

  it('gives workflow routes their own nav column', () => {
    mockPathname.value = '/org-123/brand-123/automation/workflows';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        currentApp: 'automation',
        sectionLabel: 'Automation',
      }),
    );
    expect(screen.queryByTestId('agent-thread-list')).not.toBeInTheDocument();
  });

  it('keeps the sidebar Search on non-workspace section surfaces', () => {
    mockPathname.value = '/org-123/brand-123/automation/workflows';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument();
  });

  it('gives a Studio app with several pages its own nav column (#5502)', () => {
    mockStudioNav.appsWithSecondPage.add('storyboard');
    mockPathname.value = '/org-123/brand-123/storyboard';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        currentApp: 'storyboard',
        sectionLabel: 'Storyboard',
      }),
    );
    expect(
      appSidebarSpy.mock.calls
        .at(-1)?.[0]
        .items.map((item: MenuItemConfig) => item.href),
    ).toEqual(['/storyboard', '/storyboard/archive']);
    expect(appSidebarSpy.mock.calls.at(-1)?.[0]).not.toHaveProperty('backHref');
    expect(appSidebarSpy.mock.calls.at(-1)?.[0]).not.toHaveProperty(
      'backLabel',
    );
    expect(screen.queryByTestId('agent-thread-list')).not.toBeInTheDocument();
  });

  it('gives a single-page Studio app no menu of its own (#5502)', () => {
    mockPathname.value = '/org-123/brand-123/storyboard';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(appSidebarSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
    expect(screen.getByText('Protected content')).toBeInTheDocument();
    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({ hasShellChrome: true }),
    );
  });

  it('gives Apps no menu of its own', () => {
    mockPathname.value = '/org-123/~/apps';

    render(
      <AppProtectedLayout>
        <div>Apps content</div>
      </AppProtectedLayout>,
    );

    expect(appSidebarSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
    expect(screen.getByText('Apps content')).toBeInTheDocument();
    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({ hasShellChrome: true }),
    );
  });

  it.each(['/org-123/brand-123/storyboard', '/org-123/brand-123/turbo'])(
    'keeps the threads in the sidebar on %s',
    (pathname) => {
      mockPathname.value = pathname;

      render(
        <AppProtectedLayout>
          <div>Protected content</div>
        </AppProtectedLayout>,
      );

      expect(appSidebarSpy).not.toHaveBeenCalled();
      expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
      expect(screen.getByText('Protected content')).toBeInTheDocument();
      expect(
        screen.queryByRole('link', { name: 'Back to Workspace' }),
      ).not.toBeInTheDocument();
    },
  );

  it.each([
    ['/org-123/brand-123/library', 'library', 'Library'],
    ['/org-123/brand-123/analytics', 'analytics', 'Analytics'],
    ['/org-123/brand-123/automation/workflows', 'automation', 'Automation'],
    ['/org-123/brand-123/publishing/remix', 'publishing', 'Publishing'],
  ])(
    'hands the sidebar the own menu of %s',
    (pathname, currentApp, sectionLabel) => {
      mockPathname.value = pathname;

      render(
        <AppProtectedLayout>
          <div>Protected content</div>
        </AppProtectedLayout>,
      );

      const sidebarProps = appSidebarSpy.mock.calls.at(-1)?.[0];

      expect(sidebarProps).toEqual(
        expect.objectContaining({
          currentApp,
          sectionLabel,
        }),
      );
      expect(sidebarProps).not.toHaveProperty('backHref');
      expect(sidebarProps).not.toHaveProperty('backLabel');
      expect(
        screen.queryByRole('link', { name: 'Back to Workspace' }),
      ).not.toBeInTheDocument();
    },
  );

  it('renders admin routes through the admin sidebar', () => {
    mockPathname.value = '/admin';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        items: expect.arrayContaining([
          expect.objectContaining({ label: 'Overview' }),
        ]),
      }),
    );
    expect(screen.queryByTestId('agent-thread-list')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('universal-workspace-shell'),
    ).not.toBeInTheDocument();
    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({ isWorkspaceShell: false }),
    );
  });

  it('forwards collapse state and control into the dedicated Library sidebar', () => {
    const onToggleCollapse = vi.fn();

    render(
      <AppProtectedLayoutSidebar
        currentApp="library"
        isCollapsed
        onToggleCollapse={onToggleCollapse}
        isAdminRoute={false}
        isAnalyticsRoute={false}
        isLibraryRoute
        isOrgRoute={false}
        isPublishingRoute={false}
        isDiscoveryRoute={false}
        isSettingsRoute={false}
        isStudioRoute={false}
        isAutomationRoute={false}
        adminMenuItems={[]}
        analyticsMenuItems={[]}
        libraryMenuItems={[
          { href: '/library/assets?type=image', label: 'Images' },
        ]}
        menuItems={[]}
        orgMenuItems={[]}
        publishingMenuItems={[]}
        discoveryMenuItems={[]}
        secondaryMenuItems={[]}
        settingsMenuItems={[]}
        studioMenuItems={[]}
        automationMenuItems={[]}
        messagesMenuItems={[]}
      />,
    );

    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        currentApp: 'library',
        isCollapsed: true,
        onToggleCollapse,
        sectionLabel: 'Library',
      }),
    );
  });

  it('mounts the same shared command palette search trigger on the settings sidebar in the mobile drawer as everywhere else', () => {
    render(
      <AppProtectedLayoutSidebar
        currentApp="workspace"
        isAdminRoute={false}
        isAnalyticsRoute={false}
        isLibraryRoute={false}
        isOrgRoute={false}
        isPublishingRoute={false}
        isDiscoveryRoute={false}
        isSettingsRoute
        onClose={() => undefined}
        isStudioRoute={false}
        isAutomationRoute={false}
        adminMenuItems={[]}
        analyticsMenuItems={[]}
        libraryMenuItems={[]}
        menuItems={[]}
        orgMenuItems={[]}
        publishingMenuItems={[]}
        discoveryMenuItems={[]}
        secondaryMenuItems={[]}
        settingsMenuItems={[{ href: '/settings', label: 'Personal' }]}
        studioMenuItems={[]}
        automationMenuItems={[]}
        messagesMenuItems={[]}
      />,
    );

    // No settings-only search dropdown (#4660): settings gets the same
    // shared ⌘K palette trigger as every other surface.
    expect(screen.queryByTestId('settings-search')).not.toBeInTheDocument();
    expect(screen.getByTestId('sidebar-search-trigger')).toBeInTheDocument();
    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        renderTopSlot: expect.any(Function),
      }),
    );
  });

  it('leaves Search to the top bar on the desktop menu', () => {
    appSidebarSpy.mockClear();
    render(
      <AppProtectedLayoutSidebar
        currentApp="workspace"
        isAdminRoute={false}
        isAnalyticsRoute={false}
        isLibraryRoute={false}
        isOrgRoute={false}
        isPublishingRoute={false}
        isDiscoveryRoute={false}
        isSettingsRoute={false}
        isStudioRoute={false}
        isAutomationRoute={false}
        adminMenuItems={[]}
        analyticsMenuItems={[]}
        libraryMenuItems={[]}
        menuItems={[]}
        orgMenuItems={[]}
        publishingMenuItems={[]}
        discoveryMenuItems={[]}
        secondaryMenuItems={[]}
        settingsMenuItems={[]}
        studioMenuItems={[]}
        automationMenuItems={[]}
        messagesMenuItems={[]}
      />,
    );

    expect(
      screen.queryByTestId('sidebar-search-trigger'),
    ).not.toBeInTheDocument();
  });

  it('lets a module swap its own nav panel in for the surface menu items', () => {
    render(
      <AppProtectedLayoutSidebar
        currentApp="library"
        isAdminRoute={false}
        isAnalyticsRoute={false}
        isLibraryRoute
        isOrgRoute={false}
        isPublishingRoute={false}
        isDiscoveryRoute={false}
        isSettingsRoute={false}
        isStudioRoute={false}
        isAutomationRoute={false}
        adminMenuItems={[]}
        analyticsMenuItems={[]}
        libraryMenuItems={[
          { href: '/library/assets?type=image', label: 'Images' },
        ]}
        menuItems={[]}
        orgMenuItems={[]}
        publishingMenuItems={[]}
        discoveryMenuItems={[]}
        secondaryMenuItems={[]}
        settingsMenuItems={[]}
        studioMenuItems={[]}
        automationMenuItems={[]}
        messagesMenuItems={[]}
        navPanel={{
          render: () => <div data-testid="module-nav-panel" />,
          sectionLabel: 'Collections',
        }}
      />,
    );

    // The surface keeps its identity — only the column body changes hands.
    expect(screen.getByTestId('module-nav-panel')).toBeInTheDocument();
    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        currentApp: 'library',
        items: [{ href: '/library/assets?type=image', label: 'Images' }],
        renderBody: expect.any(Function),
        sectionLabel: 'Collections',
        showPrimaryItems: true,
      }),
    );
  });

  it.each([
    [false, false],
    [true, true],
  ])(
    'lists Campaigns only on release preview %s (#5502)',
    (isReleasePreviewEnabled, isListed) => {
      mockPathname.value = '/publishing/posts';
      mockBrandState.settings.hasOrganizationBilling = true;
      mockBrandState.settings.isReleasePreviewEnabled = isReleasePreviewEnabled;

      render(
        <AppProtectedLayout>
          <div>Founder-only nav</div>
        </AppProtectedLayout>,
      );

      const items: MenuItemConfig[] = appSidebarSpy.mock.lastCall?.[0].items;
      expect(items.some((item) => item.label === 'Campaigns')).toBe(isListed);
    },
  );

  it('shows customers only Overview, Posts and Short links in Analytics (#5502, #13577)', () => {
    mockPathname.value = '/analytics/overview';
    mockBrandState.settings.hasOrganizationBilling = true;
    mockBrandState.settings.isReleasePreviewEnabled = false;

    render(
      <AppProtectedLayout>
        <div>Customer analytics</div>
      </AppProtectedLayout>,
    );

    const items: MenuItemConfig[] = appSidebarSpy.mock.lastCall?.[0].items;
    expect(items.map((item) => item.label)).toEqual([
      'Overview',
      'Posts',
      'Short links',
    ]);
  });

  it('lists only the current Studio app in its nav (#5502)', () => {
    mockStudioNav.appsWithSecondPage.add('storyboard');
    mockPathname.value = '/storyboard';
    mockBrandState.settings.hasOrganizationBilling = true;
    // Release preview isolates the nav from the Storyboard release.
    mockBrandState.settings.isReleasePreviewEnabled = true;
    mockBrandState.settings.moduleOverrides = { storyboard: true };
    render(
      <AppProtectedLayout>
        <div>Existing storyboard</div>
      </AppProtectedLayout>,
    );
    expect(
      appSidebarSpy.mock.lastCall?.[0].items.map(
        (item: MenuItemConfig) => item.href,
      ),
    ).toEqual(['/storyboard', '/storyboard/archive']);
    expect(screen.getByText('Existing storyboard')).toBeInTheDocument();
  });

  it('updates an app nav without discarding existing project content', () => {
    mockStudioNav.appsWithSecondPage.add('clipper');
    mockPathname.value = '/clipper/project-123';
    mockBrandState.settings.hasOrganizationBilling = true;
    // Release preview isolates the module switch from the #5502 release gate.
    mockBrandState.settings.isReleasePreviewEnabled = true;
    mockBrandState.settings.moduleOverrides = { clipper: true };
    const { rerender } = render(
      <AppProtectedLayout>
        <div>Existing clips</div>
      </AppProtectedLayout>,
    );
    expect(appSidebarSpy.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({
        currentApp: 'clipper',
        sectionLabel: 'Clipper',
      }),
    );
    expect(
      appSidebarSpy.mock.lastCall?.[0].items.map(
        (item: MenuItemConfig) => item.href,
      ),
    ).toEqual(['/clipper', '/clipper/archive']);
    mockBrandState.settings = {
      ...mockBrandState.settings,
      moduleOverrides: { clipper: false },
    };
    rerender(
      <AppProtectedLayout>
        <div>Existing clips</div>
      </AppProtectedLayout>,
    );
    // Switching the module off empties the nav, so the column goes away while
    // the project content stays mounted.
    expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
    expect(screen.getByText('Existing clips')).toBeInTheDocument();
  });

  it.each([true, false])(
    'lists no Studio app nav until preferences are known (loading=%s)',
    (settingsLoading) => {
      mockStudioNav.appsWithSecondPage.add('storyboard');
      mockPathname.value = '/storyboard';
      mockBrandState.settingsLoading = settingsLoading;
      mockBrandState.settings = { subscriptionTier: 'scale' };
      render(
        <AppProtectedLayout>
          <div>Existing storyboard</div>
        </AppProtectedLayout>,
      );
      expect(screen.getByText('Existing storyboard')).toBeInTheDocument();
      expect(
        (appSidebarSpy.mock.lastCall?.[0].items ?? []).map(
          (item: MenuItemConfig) => item.href,
        ),
      ).toEqual([]);
    },
  );

  it('never lists another Studio app or a retired surface in an app nav', () => {
    mockStudioNav.appsWithSecondPage.add('storyboard');
    mockPathname.value = '/storyboard';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(appSidebarSpy).toHaveBeenCalled();

    for (const otherHref of [
      '/playground',
      '/clipper',
      '/turbo',
      '/motion',
      '/editor',
      '/studio/image',
      '/studio/audio',
      '/library/voices',
    ]) {
      expect(appSidebarSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({ href: otherHref }),
          ]),
        }),
      );
    }
  });

  it('renders a dedicated discovery sidebar on discovery routes', () => {
    mockPathname.value = '/discovery/feed';

    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        currentApp: 'discovery',
        items: [
          { href: '/discovery/feed', label: 'Overview' },
          { href: '/discovery/feed?source=following', label: 'Following' },
          { href: '/discovery/ads', label: 'Ads' },
        ],
        sectionLabel: 'Discovery',
      }),
    );
    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        items: expect.not.arrayContaining([
          expect.objectContaining({
            href: '/workspace',
            label: 'Workspace',
          }),
        ]),
      }),
    );
  });

  it('keeps agent-specific navigation out of the base sidebar menu items', () => {
    render(
      <AppProtectedLayout>
        <div>Protected content</div>
      </AppProtectedLayout>,
    );

    expect(appSidebarSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        items: expect.not.arrayContaining([
          expect.objectContaining({
            href: '/agent',
            label: 'Conversations',
          }),
        ]),
      }),
    );
  });

  it('keeps the Studio Editor surface inside the workspace shell while skipping editor-only providers', () => {
    mockPathname.value = '/org-123/brand-123/editor/project-1';

    render(
      <AppProtectedLayout>
        <div>Editor canvas</div>
      </AppProtectedLayout>,
    );

    expect(protectedProvidersSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        includeAssetSelectionProvider: false,
        includeElementsProvider: false,
        includePromptBarProvider: false,
      }),
    );
    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({ isWorkspaceShell: true }),
    );
    // The Editor has a single page, so there is no module menu while the shell
    // frame itself remains.
    expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
    expect(screen.getByTestId('app-layout')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-panel')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('streak-notifications-bridge'),
    ).not.toBeInTheDocument();
  });

  it('keeps workflow editor detail routes inside the workspace shell', () => {
    mockPathname.value = '/org-123/brand-123/automation/workflows/workflow-123';

    render(
      <AppProtectedLayout>
        <div>Workflow editor</div>
      </AppProtectedLayout>,
    );

    expect(appLayoutSpy).toHaveBeenCalledWith(
      expect.objectContaining({ isWorkspaceShell: true }),
    );
    expect(screen.getByText('Workflow editor')).toBeInTheDocument();
    expect(screen.getByTestId('app-sidebar')).toBeInTheDocument();
    expect(screen.getByTestId('app-layout')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-panel')).not.toBeInTheDocument();
  });
});

const mockCreditsRuntime = vi.hoisted(() =>
  vi.fn<() => DesktopRuntimeSnapshot>(),
);
vi.mock(
  '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context',
  () => ({
    useDesktopRuntimeContext: mockCreditsRuntime,
  }),
);

const creditsCloudContext: IDesktopRuntimeContext = {
  version: 1,
  runtimeId: 'credits-runtime',
  revision: 1,
  status: 'ready',
  selectedServerId: 'credits-cloud',
  selectedServerKind: 'cloud',
  selectedApiEndpoint: 'https://example.invalid/v1',
  generationExecution: 'remote',
};
const creditsRuntimeCases = [
  {
    name: 'cloud web',
    runtime: { status: 'web', context: null },
    allowed: true,
    selfHosted: false,
    billing: true,
    price: undefined,
  },
  {
    name: 'community self-host web',
    runtime: { status: 'web', context: null },
    allowed: true,
    selfHosted: true,
    billing: false,
    price: undefined,
  },
  {
    name: 'licensed self-host web',
    runtime: { status: 'web', context: null },
    allowed: true,
    selfHosted: true,
    billing: true,
    price: undefined,
  },
  {
    name: 'configured PAYG self-host web',
    runtime: { status: 'web', context: null },
    allowed: true,
    selfHosted: true,
    billing: false,
    price: 'price_fixture',
  },
  {
    name: 'confirmed desktop cloud without billing hint',
    runtime: { status: 'ready', context: creditsCloudContext },
    allowed: true,
    selfHosted: false,
    billing: false,
    price: undefined,
  },
  {
    name: 'desktop self-host server',
    runtime: {
      status: 'ready',
      context: {
        ...creditsCloudContext,
        selectedServerId: 'credits-self-host',
        selectedServerKind: 'self-hosted',
      },
    },
    allowed: false,
    selfHosted: true,
    billing: true,
    price: undefined,
  },
  {
    name: 'cloud execution unconfirmed',
    runtime: {
      status: 'ready',
      context: { ...creditsCloudContext, generationExecution: 'unknown' },
    },
    allowed: false,
    selfHosted: false,
    billing: true,
    price: undefined,
  },
  {
    name: 'loading',
    runtime: { status: 'loading', context: null },
    allowed: false,
    selfHosted: false,
    billing: true,
    price: undefined,
  },
  {
    name: 'unavailable',
    runtime: { status: 'unavailable', context: null },
    allowed: false,
    selfHosted: false,
    billing: true,
    price: undefined,
  },
  {
    name: 'switching with old cloud context',
    runtime: { status: 'switching', context: creditsCloudContext },
    allowed: false,
    selfHosted: false,
    billing: true,
    price: undefined,
  },
] satisfies {
  name: string;
  runtime: DesktopRuntimeSnapshot;
  allowed: boolean;
  selfHosted: boolean;
  billing: boolean;
  price: string | undefined;
}[];
const creditsRuntimeTransitions: DesktopRuntimeSnapshot[] = [
  { status: 'loading', context: null },
  { status: 'unavailable', context: null },
  { status: 'ready', context: creditsCloudContext },
  { status: 'switching', context: creditsCloudContext },
  { status: 'unavailable', context: null },
  { status: 'ready', context: creditsCloudContext },
];

describe('desktop Credits navigation', () => {
  beforeEach(() => {
    mockPathname.value = '/acme/~/settings/general';
    mockRouteParams.orgSlug = 'acme';
    mockRouteParams.brandSlug = undefined;
  });
  it.each(creditsRuntimeCases)(
    '$name',
    ({ runtime, allowed, selfHosted, billing }) => {
      mockCreditsBilling.value = billing;
      vi.stubEnv('GENFEED_CLOUD', selfHosted ? '0' : '1');
      vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', selfHosted ? '0' : '1');
      mockCreditsRuntime.mockReturnValue(runtime);
      const { result, unmount } = renderHook(() => useAppProtectedLayout());
      expect(
        result.current.settingsMenuItems.some(
          (item) => item.href === '/settings/credits',
        ),
      ).toBe(allowed);
      expect(
        result.current.settingsMenuItems.some(
          (item) => item.href === '/settings/general',
        ),
      ).toBe(true);
      unmount();
    },
  );
  it('updates the organization menu on the same mounted instance', () => {
    mockCreditsRuntime.mockReturnValue(creditsRuntimeTransitions[0]);
    const { result, rerender, unmount } = renderHook(() =>
      useAppProtectedLayout(),
    );
    creditsRuntimeTransitions.forEach((runtime, index) => {
      mockCreditsRuntime.mockReturnValue(runtime);
      rerender();
      expect(
        result.current.settingsMenuItems.some(
          (item) => item.href === '/settings/credits',
        ),
      ).toBe(index === 2 || index === 5);
      expect(
        result.current.settingsMenuItems.some(
          (item) => item.href === '/settings/general',
        ),
      ).toBe(true);
    });
    unmount();
  });
});

describe('Subscription runtime boundary', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('Unexpected fetch');
      }),
    );
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        constructor() {
          throw new Error('Unexpected XHR');
        }
      },
    );
    vi.stubGlobal(
      'WebSocket',
      class {
        constructor() {
          throw new Error('Unexpected WebSocket');
        }
      },
    );
    vi.stubGlobal(
      'open',
      vi.fn(() => {
        throw new Error('Unexpected browser open');
      }),
    );

    mockPathname.value = '/acme/~/settings/general';
    mockRouteParams.orgSlug = 'acme';
    mockRouteParams.brandSlug = undefined;
    mockCreditsBilling.value = true;
    mockCreditsRuntime.mockReturnValue({
      status: 'ready',
      context: creditsCloudContext,
    });
  });
  it.each([
    ['web', { status: 'web', context: null }, true],
    ['cloud', { status: 'ready', context: creditsCloudContext }, true],
    [
      'self-hosted cloud',
      {
        status: 'ready',
        context: { ...creditsCloudContext, selectedServerKind: 'self-hosted' },
      },
      true,
    ],
    [
      'unknown execution cloud',
      {
        status: 'ready',
        context: { ...creditsCloudContext, generationExecution: 'unknown' },
      },
      true,
    ],
    ['loading', { status: 'loading', context: null }, false],
    ['unavailable', { status: 'unavailable', context: null }, false],
    [
      'switching from cloud',
      { status: 'switching', context: creditsCloudContext },
      false,
    ],
  ] satisfies [string, DesktopRuntimeSnapshot, boolean][])(
    'keeps Subscription and sibling destinations correct for %s',
    (_name, snapshot, allowed) => {
      mockCreditsRuntime.mockReturnValue(snapshot);
      const { result, unmount } = renderHook(() => useAppProtectedLayout());
      const hrefs = result.current.settingsMenuItems.map((item) => item.href);
      expect(hrefs.includes('/settings/subscription')).toBe(allowed);
      expect(hrefs).toEqual(
        expect.arrayContaining([
          '/settings/general',
          '/settings/memory',
          '/settings/referrals',
          '/settings/earnings',
        ]),
      );
      unmount();
    },
  );
  it.each(['cloud', 'self-hosted'] as const)(
    'updates the same %s sidebar across runtime transitions',
    (selectedServerKind) => {
      const cloud: IDesktopRuntimeContext = {
        ...creditsCloudContext,
        selectedServerKind,
      };
      const transitions: [DesktopRuntimeSnapshot, boolean][] = [
        [{ status: 'loading', context: null }, false],
        [{ status: 'web', context: null }, true],
        [{ status: 'ready', context: cloud }, true],
        [{ status: 'switching', context: cloud }, false],
        [{ status: 'ready', context: cloud }, true],
        [{ status: 'unavailable', context: null }, false],
        [{ status: 'ready', context: cloud }, true],
        [{ status: 'ready', context: cloud }, true],
      ];
      mockCreditsRuntime.mockReturnValue({ status: 'loading', context: null });
      const { result, rerender, unmount } = renderHook(() =>
        useAppProtectedLayout(),
      );
      for (const [snapshot, allowed] of transitions) {
        mockCreditsRuntime.mockReturnValue(snapshot);
        rerender();
        const hrefs = result.current.settingsMenuItems.map((item) => item.href);
        expect(hrefs.includes('/settings/subscription')).toBe(allowed);
        expect(hrefs).toEqual(
          expect.arrayContaining([
            '/settings/general',
            '/settings/memory',
            '/settings/referrals',
            '/settings/earnings',
          ]),
        );
      }
      unmount();
    },
  );
  it('keeps the existing false-hint denial in web mode', () => {
    mockCreditsBilling.value = false;
    mockCreditsRuntime.mockReturnValue({ status: 'web', context: null });
    const { result, unmount } = renderHook(() => useAppProtectedLayout());
    expect(
      result.current.settingsMenuItems.some(
        (item) => item.href === '/settings/subscription',
      ),
    ).toBe(false);
    unmount();
  });
});
