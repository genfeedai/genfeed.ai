import CloudSyncIndicator from '@/components/cloud-sync-indicator/CloudSyncIndicator';

vi.mock('@/components/shell/NotificationInboxToggle', () => ({
  default: (props: {
    isDisabled?: boolean;
    isPressed: boolean;
    onToggle: () => void;
  }) => (
    <button
      aria-expanded={props.isPressed}
      data-testid="topbar-notifications-toggle"
      disabled={props.isDisabled}
      onClick={props.onToggle}
      type="button"
    >
      Notifications
    </button>
  ),
}));
vi.mock('@/components/shell/GenerationToasts', () => ({
  default: () => null,
}));
vi.mock('@/components/shell/TopbarAppsMenu', () => ({
  default: () => <button data-testid="topbar-apps-menu" type="button" />,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import {
  type ButtonHTMLAttributes,
  cloneElement,
  isValidElement,
  type ReactNode,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let mockSearchParams = new URLSearchParams();
const brandSwitcherSpy = vi.hoisted(() => vi.fn());
const mockPush = vi.hoisted(() => vi.fn());
const mockPathname = vi.hoisted(() => ({
  value: '/acme/brand/workspace',
}));
const agentDockState = vi.hoisted(() => ({
  value: null as {
    isAvailable: boolean;
    isOpen: boolean;
    panel?: {
      activeView: 'agent' | 'details' | 'history' | 'notifications' | null;
      canShowContext: boolean;
      close: () => void;
      selectView: (
        view: 'agent' | 'details' | 'history' | 'notifications',
      ) => void;
    } | null;
    toggle: () => void;
  } | null,
}));
const contextSidebarState = vi.hoisted(() => ({
  value: null as {
    isMobileOpen: boolean;
    isOpen: boolean;
    reveal: () => void;
    selection: { id: string; kind: 'asset'; title: string } | null;
    setIsMobileOpen: (isMobileOpen: boolean) => void;
    toggle: () => void;
  } | null,
}));
const originalLocation = window.location;

vi.mock('@genfeedai/contracts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/contracts')>()),
  ButtonSize: { ICON: 'icon' },
  ButtonVariant: { GHOST: 'ghost', UNSTYLED: 'unstyled' },
  SettingsSurface: {
    BRAND: 'brand',
    ORGANIZATION: 'organization',
    PERSONAL: 'personal',
  },
}));

vi.mock('@genfeedai/contracts/constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/contracts/constants')>()),
  APP_DISPLAY_LABELS: {
    admin: 'Admin',
    agent: 'Agent',
    analytics: 'Analytics',
    automation: 'Automation',
    discovery: 'Discovery',
    library: 'Library',
    messages: 'Messages',
    publishing: 'Publishing',
    playground: 'Playground',
    workspace: 'Workspace',
  },
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: 'brand',
    href: (nextHref: string) => nextHref,
    orgHref: (nextHref: string) => `/acme/~${nextHref.replace(/^\//, '')}`,
    orgSlug: 'acme',
  }),
}));

const brandContextState = vi.hoisted(() => ({
  brands: [
    {
      id: 'brand',
      label: 'Acme Brand',
      organization: { id: 'org', slug: 'acme' },
      slug: 'brand',
    },
  ] as Array<{
    id: string;
    label: string;
    organization: { id: string; slug: string };
    slug: string;
  }>,
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand',
    brands: brandContextState.brands,
    selectedBrand: {
      id: 'brand',
      label: 'Acme Brand',
      organization: { id: 'org', slug: 'acme' },
      slug: 'brand',
    },
    setBrandId: vi.fn(),
    setOrganizationId: vi.fn(),
  }),
}));

vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({ status: 'matched' }),
  }),
);

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    asChild,
    children,
    onClick,
    ariaLabel,
    className,
    isDisabled,
    ...props
  }: {
    asChild?: boolean;
    children: ReactNode;
    onClick?: () => void;
    ariaLabel?: string;
    className?: string;
    isDisabled?: boolean;
  } & ButtonHTMLAttributes<HTMLButtonElement>) => {
    if (asChild && isValidElement<{ className?: string }>(children)) {
      const {
        size: _size,
        tooltip: _tooltip,
        variant: _variant,
        withWrapper: _withWrapper,
        ...slotProps
      } = props as Record<string, unknown>;
      return cloneElement(children, {
        ...slotProps,
        className: [className, children.props.className]
          .filter(Boolean)
          .join(' '),
      });
    }

    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        className={className}
        disabled={isDisabled}
        {...props}
      >
        {children}
      </button>
    );
  },
}));

vi.mock('@contexts/ui/agent-dock-context', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@contexts/ui/agent-dock-context')>();
  return {
    ...actual,
    useAgentDock: () => agentDockState.value,
  };
});

vi.mock('@contexts/ui/context-sidebar-context', () => ({
  useContextSidebar: () => contextSidebarState.value,
}));

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    (
      ({
        'common.apps': { title: 'Apps', breadcrumbLabel: 'Breadcrumb' },
        'common.appRail': {
          launcher: 'Apps',
        },
        'common.agentDock': {
          close: 'Close agent',
          open: 'Open agent',
          unavailable: 'Agent is the main view here',
        },
        'common.sidebar': {
          collapse: 'Collapse sidebar',
        },
        'common.sidePanel': {
          closeContext: 'Close context',
          openContext: 'Open context',
          contextUnavailable: 'No sidebar available on this page.',
        },
      }) as Record<string, Record<string, string>>
    )[namespace]?.[key] ?? key,
}));

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useHasAppsBeyondDashboard: () => true,
}));

vi.mock(
  '@/components/menus/organization-switcher/OrganizationSwitcher',
  () => ({
    default: () => (
      <button type="button" data-testid="organization-switcher">
        Organization
      </button>
    ),
  }),
);

vi.mock('@/components/menus/switchers/MenuBrandSwitcher', () => ({
  default: (props: {
    brandId?: string;
    clearSelectionAction?: {
      ariaLabel?: string;
      onSelect: () => void;
    };
    variant?: string;
  }) => {
    brandSwitcherSpy(props);

    return (
      <div>
        <button type="button" data-testid="brand-switcher">
          {props.variant}:{props.brandId || 'none'}
        </button>
        {props.clearSelectionAction ? (
          <button
            type="button"
            data-testid="clear-brand-selection"
            aria-label={props.clearSelectionAction.ariaLabel}
            onClick={props.clearSelectionAction.onSelect}
          >
            clear
          </button>
        ) : null}
      </div>
    );
  },
}));

vi.mock('@/components/topbars/credits-bar/CreditsLiveSync', () => ({
  default: () => <span data-testid="credits-live-sync" />,
}));

vi.mock('@/components/topbars/credits-bar/TopbarCreditsStatus', () => ({
  default: () => <span data-testid="topbar-credits-status" />,
}));

vi.mock('@/components/cloud-sync-indicator/CloudSyncIndicator', () => ({
  default: vi.fn(() => <div data-testid="cloud-sync-indicator" />),
}));

vi.mock('@/components/shell/TopbarActivityMenu', () => ({
  default: () => <div data-testid="topbar-activity-menu" />,
}));

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt?: string; src?: string }) => (
    <img alt={alt} src={src} />
  ),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: ReactNode;
    href: string;
  } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname.value,
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => mockSearchParams,
}));

const { default: AppProtectedTopbar } = await import('./AppProtectedTopbar');

describe('AppProtectedTopbar', () => {
  beforeEach(() => {
    mockSearchParams = new URLSearchParams();
    mockPathname.value = '/acme/brand/workspace';
    contextSidebarState.value = null;
    agentDockState.value = null;
    brandSwitcherSpy.mockClear();
    brandContextState.brands = [
      {
        id: 'brand',
        label: 'Acme Brand',
        organization: { id: 'org', slug: 'acme' },
        slug: 'brand',
      },
    ];
    mockPush.mockClear();
    delete process.env.NEXT_PUBLIC_DESKTOP_SHELL;
    delete process.env.NEXT_PUBLIC_GENFEED_CLOUD;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, hostname: 'localhost' },
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
      writable: true,
    });
  });

  function mountShellPanel() {
    agentDockState.value = {
      isAvailable: true,
      isOpen: false,
      panel: {
        activeView: null,
        canShowContext: true,
        close: vi.fn(),
        selectView: vi.fn(),
      },
      toggle: vi.fn(),
    };
  }

  it('leads with the brand switcher, then a left-aligned breadcrumb', () => {
    mountShellPanel();
    render(
      <AppProtectedTopbar
        orgSlug="acme"
        brandSlug="brand"
        currentApp="playground"
      />,
    );

    const brand = screen.getByTestId('brand-switcher');
    const breadcrumbs = screen.getByRole('navigation', {
      name: 'Breadcrumb',
    });
    const activityMenu = screen.getByTestId('topbar-notifications-toggle');
    const cloudSyncIndicator = screen.getByTestId('cloud-sync-indicator');
    const topbarInner = screen.getByTestId('app-protected-topbar-inner');

    expect(
      screen.getByTestId('app-protected-topbar-breadcrumb'),
    ).toContainElement(breadcrumbs);
    expect(topbarInner).not.toHaveClass('justify-center');
    expect(breadcrumbs).toHaveTextContent('Playground');
    expect(
      brand.compareDocumentPosition(breadcrumbs) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      breadcrumbs.compareDocumentPosition(activityMenu) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      cloudSyncIndicator.compareDocumentPosition(activityMenu) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('keeps the breadcrumb and the account controls on the trailing edge on a plain page', () => {
    mountShellPanel();
    render(
      <AppProtectedTopbar
        orgSlug="acme"
        brandSlug="brand"
        currentApp="playground"
      />,
    );

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent('Playground');
    expect(screen.getByTestId('app-protected-topbar-trailing')).toHaveClass(
      'ml-auto',
    );
  });

  it("keeps the panel toggles in the side panel's header, apart from the page's controls", () => {
    mountShellPanel();
    render(<AppProtectedTopbar orgSlug="acme" brandSlug="brand" />);

    const panelHeader = screen.getByTestId('topbar-panel-header');
    const pageControls = screen.getByTestId('app-protected-topbar-trailing');
    const toggles = screen.getByTestId('topbar-panel-toggles');
    expect(panelHeader).toContainElement(toggles);
    expect(pageControls).not.toContainElement(toggles);
    expect(pageControls).toContainElement(
      screen.getByTestId('topbar-apps-menu'),
    );
    // As wide as the open panel, the shell's or the page's own.
    expect(panelHeader).toHaveClass(
      'md:min-w-[max(var(--workspace-inspector-width,0px),var(--shell-page-panel-width,0px))]',
    );
  });

  it('leaves the switchers to the menu while it is open beside the page', () => {
    const { rerender } = render(
      <AppProtectedTopbar orgSlug="acme" brandSlug="brand" isBesideMenu />,
    );
    expect(screen.queryByTestId('brand-switcher')).not.toBeInTheDocument();

    rerender(<AppProtectedTopbar orgSlug="acme" brandSlug="brand" />);
    expect(screen.getByTestId('brand-switcher')).toBeInTheDocument();
  });

  it('puts the Apps menu before the panel toggles', () => {
    mountShellPanel();
    render(<AppProtectedTopbar orgSlug="acme" brandSlug="brand" />);

    const apps = screen.getByTestId('topbar-apps-menu');
    const activityMenu = screen.getByTestId('topbar-notifications-toggle');

    expect(
      apps.compareDocumentPosition(activityMenu) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('leaves no slot after Apps without cloud sync', () => {
    vi.mocked(CloudSyncIndicator).mockReturnValueOnce(null);
    mountShellPanel();
    render(<AppProtectedTopbar orgSlug="acme" brandSlug="brand" />);

    expect(
      screen.getByTestId('app-protected-topbar-trailing').lastElementChild,
    ).toContainElement(screen.getByTestId('topbar-apps-menu'));
  });

  it('gives every trailing group one gap and the panel toggle the shared icon size', () => {
    mountShellPanel();
    render(<AppProtectedTopbar orgSlug="acme" brandSlug="brand" />);

    const trailing = screen.getByTestId('app-protected-topbar-trailing');
    const apps = screen.getByTestId('topbar-apps-menu');
    const chat = screen.getByTestId('topbar-agent-dock-toggle');

    // The Apps and Notifications buttons are mocked here; their own tests
    // assert the same size.
    expect(chat).toHaveClass('size-8', 'shrink-0');

    // No group spaces its icons differently: the cluster, the Apps group and
    // the panel toggles all use the same gap at every width.
    for (const group of [
      trailing,
      apps.parentElement,
      screen.getByTestId('topbar-panel-toggles'),
    ]) {
      expect(group).toHaveClass('gap-1');
      expect(group?.className).not.toMatch(/\bmd:gap-/);
    }
  });

  it('shows a single Apps breadcrumb with organization selection and no brand selector', () => {
    mockPathname.value = '/acme/~/apps';
    render(<AppProtectedTopbar orgSlug="acme" currentApp="workspace" />);
    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/^Apps$/);
    expect(screen.queryByTestId('brand-switcher')).toBeNull();
  });

  it('leaves app navigation to the rail', () => {
    render(<AppProtectedTopbar orgSlug="acme" currentApp="playground" />);

    expect(
      screen.queryByRole('button', { name: 'Switch app' }),
    ).not.toBeInTheDocument();
  });

  it('renders admin chrome without brand, credits, account, or cloud controls', () => {
    render(
      <AppProtectedTopbar
        chrome="admin"
        orgSlug="acme"
        brandSlug="brand"
        currentApp="workspace"
      />,
    );

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent('Admin');
    expect(screen.queryByTestId('brand-switcher')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('topbar-activity-menu'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('cloud-sync-indicator'),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('credits-live-sync')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('topbar-credits-status'),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('topbar-apps-menu')).not.toBeInTheDocument();
  });

  it('keeps the wallet synced and puts the credits status before the panel toggles', () => {
    mountShellPanel();
    render(<AppProtectedTopbar />);

    const activityMenu = screen.getByTestId('topbar-notifications-toggle');
    const cloudSyncIndicator = screen.getByTestId('cloud-sync-indicator');
    const creditsStatus = screen.getByTestId('topbar-credits-status');

    expect(screen.getByTestId('credits-live-sync')).toBeInTheDocument();
    expect(screen.queryByTestId('topbar-credits-trigger')).toBeNull();
    expect(
      creditsStatus.compareDocumentPosition(activityMenu) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      cloudSyncIndicator.compareDocumentPosition(activityMenu) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('does not render a settings cog in the topbar (settings lives in the sidebar user menu)', () => {
    render(<AppProtectedTopbar />);

    expect(screen.queryByTitle('Settings')).not.toBeInTheDocument();
  });

  it('keeps the mobile menu in the topbar and the mark out of it', () => {
    render(<AppProtectedTopbar isMenuOpen onMenuToggle={vi.fn()} />);

    expect(
      screen.getByRole('button', { name: 'Close navigation menu' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Expand sidebar' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Collapse sidebar' }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('app-protected-topbar-inner')).not.toHaveClass(
      'pl-14',
    );
  });

  it('puts organization, brand, then the breadcrumb', () => {
    render(<AppProtectedTopbar brandSlug="brand" orgSlug="acme" />);

    const organization = screen.getByTestId('organization-switcher');
    const brand = screen.getByTestId('brand-switcher');
    const breadcrumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });

    expect(
      organization.compareDocumentPosition(brand) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      brand.compareDocumentPosition(breadcrumbs) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Collapse sidebar' }),
    ).not.toBeInTheDocument();
  });

  it('does not mount a topbar account menu when the sidebar is collapsed', () => {
    const { container } = render(<AppProtectedTopbar onMenuToggle={vi.fn()} />);

    expect(screen.queryByTestId('topbar-account-menu')).toBeNull();
    expect(
      container.querySelector('[data-testid="user-dropdown-trigger"]'),
    ).toBeNull();
  });

  function selectAsset(
    overrides: Partial<NonNullable<typeof contextSidebarState.value>> = {},
  ) {
    const state = {
      isMobileOpen: false,
      isOpen: true,
      selection: {
        id: 'asset-1',
        kind: 'asset' as const,
        title: 'Launch still',
      },
      reveal: vi.fn(),
      setIsMobileOpen: vi.fn(),
      toggle: vi.fn(),
      ...overrides,
    };
    contextSidebarState.value = state;
    return state;
  }

  it('opens the selection from the Context toggle when no shell panel exists', () => {
    const state = selectAsset({ isOpen: false });

    render(<AppProtectedTopbar chrome="admin" />);

    const button = screen.getByTestId('topbar-context-toggle');
    expect(button).toHaveAccessibleName('Open context');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAttribute('data-active', 'false');
    fireEvent.click(button);
    expect(state.reveal).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('topbar-agent-dock-toggle')).toBeNull();
  });

  it('closes the selection from the Context toggle on desktop and in the drawer', () => {
    const state = selectAsset();
    const { rerender } = render(<AppProtectedTopbar chrome="admin" />);

    const button = screen.getByTestId('topbar-context-toggle');
    expect(button).toHaveAccessibleName('Close context');
    expect(button).toHaveAttribute('data-active', 'true');
    fireEvent.click(button);
    expect(state.toggle).toHaveBeenCalledTimes(1);

    const drawerState = selectAsset({ isMobileOpen: true, isOpen: false });
    rerender(<AppProtectedTopbar chrome="admin" />);
    fireEvent.click(screen.getByTestId('topbar-context-toggle'));
    expect(drawerState.setIsMobileOpen).toHaveBeenCalledWith(false);
  });

  it('keeps Context disabled in admin without a selection', () => {
    render(<AppProtectedTopbar chrome="admin" />);

    expect(screen.getByTestId('topbar-context-toggle')).toBeDisabled();
  });

  it('drives the shell panel from Chat and Context, with History under Chat', () => {
    const panel = {
      activeView: 'agent' as
        | 'agent'
        | 'details'
        | 'history'
        | 'notifications'
        | null,
      canShowContext: true,
      close: vi.fn(),
      selectView: vi.fn(),
    };
    agentDockState.value = {
      isAvailable: true,
      isOpen: true,
      panel,
      toggle: vi.fn(),
    };

    const { rerender } = render(<AppProtectedTopbar />);

    const chat = screen.getByTestId('topbar-agent-dock-toggle');
    const context = screen.getByTestId('topbar-context-toggle');
    expect(chat).toHaveAttribute('aria-expanded', 'true');
    expect(context).toHaveAttribute('aria-expanded', 'false');
    expect(context).toHaveAccessibleName('Open context');

    fireEvent.click(context);
    expect(panel.selectView).toHaveBeenCalledWith('details');
    fireEvent.click(chat);
    expect(panel.close).toHaveBeenCalledTimes(1);

    agentDockState.value = {
      ...agentDockState.value,
      panel: { ...panel, activeView: 'details' },
    };
    rerender(<AppProtectedTopbar />);
    expect(screen.getByTestId('topbar-context-toggle')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByTestId('topbar-agent-dock-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    fireEvent.click(screen.getByTestId('topbar-agent-dock-toggle'));
    expect(panel.selectView).toHaveBeenCalledWith('agent');

    agentDockState.value = {
      ...agentDockState.value,
      panel: { ...panel, activeView: 'history' },
    };
    rerender(<AppProtectedTopbar />);
    expect(screen.getByTestId('topbar-agent-dock-toggle')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('opens Notifications in the shell panel and closes it from the bell', () => {
    const panel = {
      activeView: null as 'agent' | 'notifications' | null,
      canShowContext: true,
      close: vi.fn(),
      selectView: vi.fn(),
    };
    agentDockState.value = {
      isAvailable: true,
      isOpen: false,
      panel,
      toggle: vi.fn(),
    };

    const { rerender } = render(<AppProtectedTopbar />);

    const bell = screen.getByTestId('topbar-notifications-toggle');
    expect(bell).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(bell);
    expect(panel.selectView).toHaveBeenCalledWith('notifications');

    agentDockState.value = {
      ...agentDockState.value,
      panel: { ...panel, activeView: 'notifications' },
    };
    rerender(<AppProtectedTopbar />);
    expect(screen.getByTestId('topbar-notifications-toggle')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByTestId('topbar-agent-dock-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    fireEvent.click(screen.getByTestId('topbar-notifications-toggle'));
    expect(panel.close).toHaveBeenCalledTimes(1);
  });

  it('shows the Context toggle with the panel icon, not the help icon', () => {
    agentDockState.value = {
      isAvailable: true,
      isOpen: false,
      panel: {
        activeView: null,
        canShowContext: true,
        close: vi.fn(),
        selectView: vi.fn(),
      },
      toggle: vi.fn(),
    };

    render(<AppProtectedTopbar />);

    const context = screen.getByTestId('topbar-context-toggle');
    expect(context.querySelector('.lucide-panel-right')).not.toBeNull();
    expect(context.querySelector('.lucide-info')).toBeNull();
  });

  it('offers no bell in admin or on a page without a side panel', () => {
    agentDockState.value = {
      isAvailable: true,
      isOpen: false,
      panel: {
        activeView: null,
        canShowContext: true,
        close: vi.fn(),
        selectView: vi.fn(),
      },
      toggle: vi.fn(),
    };
    const { rerender } = render(<AppProtectedTopbar chrome="admin" />);
    expect(screen.queryByTestId('topbar-notifications-toggle')).toBeNull();

    agentDockState.value = {
      isAvailable: true,
      isOpen: false,
      toggle: vi.fn(),
    };
    mockPathname.value = '/acme/brand/nope/nowhere';
    rerender(<AppProtectedTopbar />);
    expect(screen.queryByTestId('topbar-notifications-toggle')).toBeNull();
  });

  it('holds the places of Notifications and Chat until the side panel is ready', () => {
    agentDockState.value = {
      isAvailable: false,
      isOpen: false,
      toggle: vi.fn(),
    };

    const { rerender } = render(<AppProtectedTopbar />);
    expect(screen.getByTestId('topbar-notifications-toggle')).toBeDisabled();
    expect(screen.getByTestId('topbar-agent-dock-toggle')).toBeEnabled();

    // The conversation is the page there, so Chat never arrives.
    mockPathname.value = '/acme/brand/agent';
    rerender(<AppProtectedTopbar />);
    expect(screen.getByTestId('topbar-notifications-toggle')).toBeDisabled();
    expect(screen.queryByTestId('topbar-agent-dock-toggle')).toBeNull();
  });

  it('disables Context where the shell has nothing to show', () => {
    agentDockState.value = {
      isAvailable: false,
      isOpen: false,
      panel: {
        activeView: null,
        canShowContext: false,
        close: vi.fn(),
        selectView: vi.fn(),
      },
      toggle: vi.fn(),
    };

    render(<AppProtectedTopbar />);

    const button = screen.getByTestId('topbar-context-toggle');
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleName('No sidebar available on this page.');
    expect(button).toHaveAttribute('data-active', 'false');
    expect(button).not.toHaveAttribute('aria-controls');
    expect(screen.queryByTestId('topbar-agent-dock-toggle')).toBeNull();
  });

  it('toggles the agent panel from the topbar', () => {
    const toggle = vi.fn();
    agentDockState.value = { isAvailable: true, isOpen: false, toggle };

    render(<AppProtectedTopbar />);

    const button = screen.getByTestId('topbar-agent-dock-toggle');
    expect(button).toHaveAccessibleName('Open agent');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('shows the agent panel toggle as open while the panel is open', () => {
    agentDockState.value = {
      isAvailable: true,
      isOpen: true,
      toggle: vi.fn(),
    };

    render(<AppProtectedTopbar />);

    const button = screen.getByTestId('topbar-agent-dock-toggle');
    expect(button).toHaveAccessibleName('Close agent');
    expect(button).toHaveAttribute('aria-expanded', 'true');
  });

  it('hides the agent panel toggle when the dock is unavailable', () => {
    agentDockState.value = {
      isAvailable: false,
      isOpen: false,
      panel: {
        activeView: null,
        canShowContext: true,
        close: vi.fn(),
        selectView: vi.fn(),
      },
      toggle: vi.fn(),
    };

    render(<AppProtectedTopbar />);

    expect(screen.queryByTestId('topbar-agent-dock-toggle')).toBeNull();
  });
});
