import CloudSyncIndicator from '@/components/cloud-sync-indicator/CloudSyncIndicator';

vi.mock('@/components/side-panel/TopbarSidePanelToggle', () => ({
  default: ({ isAdminChrome }: { isAdminChrome: boolean }) => (
    <button
      data-admin={isAdminChrome}
      data-testid="topbar-side-panel-toggle"
      type="button"
    />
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
const mockPush = vi.hoisted(() => vi.fn());
const mockPathname = vi.hoisted(() => ({
  value: '/acme/brand/workspace',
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

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    (
      ({
        'common.apps': { title: 'Apps', breadcrumbLabel: 'Breadcrumb' },
        'common.appRail': {
          launcher: 'Apps',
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

vi.mock('@/components/menus/scope-switcher/ScopeSwitcher', () => ({
  default: (props: { isAdminChrome?: boolean }) =>
    props.isAdminChrome ? null : (
      <button type="button" data-testid="scope-switcher">
        Scope
      </button>
    ),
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

  it('leads with the brand and organization switcher, then a left-aligned breadcrumb', () => {
    render(
      <AppProtectedTopbar
        orgSlug="acme"
        brandSlug="brand"
        currentApp="playground"
      />,
    );

    const brand = screen.getByTestId('scope-switcher');
    const breadcrumbs = screen.getByRole('navigation', {
      name: 'Breadcrumb',
    });
    const panelToggle = screen.getByTestId('topbar-side-panel-toggle');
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
      breadcrumbs.compareDocumentPosition(panelToggle) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      cloudSyncIndicator.compareDocumentPosition(panelToggle) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('keeps the breadcrumb and the account controls on the trailing edge on a plain page', () => {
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

  it("keeps the panel toggle in the side panel's header, apart from the page's controls", () => {
    render(<AppProtectedTopbar orgSlug="acme" brandSlug="brand" />);

    const panelHeader = screen.getByTestId('topbar-panel-header');
    const pageControls = screen.getByTestId('app-protected-topbar-trailing');
    const toggles = screen.getByTestId('topbar-side-panel-toggle');
    expect(panelHeader).toContainElement(toggles);
    expect(pageControls).not.toContainElement(toggles);
    expect(pageControls).toContainElement(
      screen.getByTestId('topbar-apps-menu'),
    );
    // As wide as the open panel.
    expect(panelHeader).toHaveClass(
      'md:min-w-[var(--workspace-inspector-width,0px)]',
    );
    // The last page control never touches an open panel's edge.
    expect(screen.getByTestId('app-protected-topbar-page')).toHaveClass(
      'md:pr-[min(0.75rem,var(--workspace-inspector-width,0px))]',
    );
  });

  it('leaves the switcher to the menu while it is open beside the page', () => {
    const { rerender } = render(
      <AppProtectedTopbar orgSlug="acme" brandSlug="brand" isBesideMenu />,
    );
    expect(screen.queryByTestId('scope-switcher')).not.toBeInTheDocument();

    rerender(<AppProtectedTopbar orgSlug="acme" brandSlug="brand" />);
    expect(screen.getByTestId('scope-switcher')).toBeInTheDocument();
  });

  it('puts the Apps menu before the panel toggle', () => {
    render(<AppProtectedTopbar orgSlug="acme" brandSlug="brand" />);

    const apps = screen.getByTestId('topbar-apps-menu');
    const panelToggle = screen.getByTestId('topbar-side-panel-toggle');

    expect(
      apps.compareDocumentPosition(panelToggle) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('leaves no slot after Apps without cloud sync', () => {
    vi.mocked(CloudSyncIndicator).mockReturnValueOnce(null);
    render(<AppProtectedTopbar orgSlug="acme" brandSlug="brand" />);

    expect(
      screen.getByTestId('app-protected-topbar-trailing').lastElementChild,
    ).toContainElement(screen.getByTestId('topbar-apps-menu'));
  });

  it('gives every trailing group one gap', () => {
    render(<AppProtectedTopbar orgSlug="acme" brandSlug="brand" />);

    const trailing = screen.getByTestId('app-protected-topbar-trailing');
    const apps = screen.getByTestId('topbar-apps-menu');

    // No group spaces its icons differently: the cluster, the Apps group and
    // the panel's controls all use the same gap at every width.
    for (const group of [
      trailing,
      apps.parentElement,
      screen.getByTestId('topbar-side-panel-toggle').parentElement,
    ]) {
      expect(group).toHaveClass('gap-1');
      expect(group?.className).not.toMatch(/\bmd:gap-/);
    }
  });

  it('shows a single Apps breadcrumb on the Apps page', () => {
    mockPathname.value = '/acme/~/apps';
    render(<AppProtectedTopbar orgSlug="acme" currentApp="workspace" />);
    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/^Apps$/);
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
    expect(screen.queryByTestId('scope-switcher')).not.toBeInTheDocument();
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

  it('keeps the wallet synced and puts the credits status before the panel toggle', () => {
    render(<AppProtectedTopbar />);

    const panelToggle = screen.getByTestId('topbar-side-panel-toggle');
    const cloudSyncIndicator = screen.getByTestId('cloud-sync-indicator');
    const creditsStatus = screen.getByTestId('topbar-credits-status');

    expect(screen.getByTestId('credits-live-sync')).toBeInTheDocument();
    expect(screen.queryByTestId('topbar-credits-trigger')).toBeNull();
    expect(
      creditsStatus.compareDocumentPosition(panelToggle) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      cloudSyncIndicator.compareDocumentPosition(panelToggle) &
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

  it('does not mount a topbar account menu when the sidebar is collapsed', () => {
    const { container } = render(<AppProtectedTopbar onMenuToggle={vi.fn()} />);

    expect(screen.queryByTestId('topbar-account-menu')).toBeNull();
    expect(
      container.querySelector('[data-testid="user-dropdown-trigger"]'),
    ).toBeNull();
  });
});
