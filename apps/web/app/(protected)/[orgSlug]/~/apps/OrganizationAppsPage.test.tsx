// @vitest-environment jsdom

import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import '@testing-library/jest-dom/vitest';
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSidebarKeptPages } from '@/components/shell/app-sidebar/sidebar-pages.store';

const mocks = vi.hoisted(() => ({
  brand: {
    selectedBrand: { slug: 'moonrise' } as { slug?: string } | undefined,
    settings: {
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: true,
      moduleOverrides: {},
    } as Record<string, unknown> | null,
    settingsLoading: false,
  },
  flags: {} as Record<string, unknown>,
  orgSlug: 'acme',
  role: 'owner' as string | undefined,
  install: vi.fn(),
  installed: {
    installedAppIds: ['turbo'] as string[],
    pendingAppIds: [] as string[],
    status: 'ready' as 'loading' | 'ready' | 'error',
  },
  uninstall: vi.fn(),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => mocks.brand,
}));
vi.mock('@/hooks/feature-flags/provider', () => ({
  useFeatureFlagContext: () => ({ flags: mocks.flags, isConfigured: false }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    orgHref: (path: string) => `/${mocks.orgSlug}/~${path}`,
    orgSlug: mocks.orgSlug,
  }),
}));
vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => mocks.role,
}));
vi.mock('@/components/shell/installed-apps.provider', () => ({
  useInstalledApps: () => ({
    ...mocks.installed,
    install: mocks.install,
    uninstall: mocks.uninstall,
  }),
}));
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    children: ReactNode;
    href: string;
  }) => (
    <a {...props} href={href}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/~/apps',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const { default: AppsPage } = await import('./OrganizationAppsPage');

/** The page puts a selected app's details in the shell's context sidebar. */
function OrganizationAppsPage() {
  return (
    <ContextSidebarProvider>
      <AppsPage />
      <ContextSidebarOutlet />
    </ContextSidebarProvider>
  );
}

/** Admin → Flags as the release migration leaves it, plus Storyboard an operator released. */
const RELEASED_FLAGS = {
  release_analytics: true,
  release_discovery: true,
  release_publishing: true,
  release_storyboard: true,
  release_turbo: true,
};

function card(appId: string): HTMLElement {
  return screen.getByTestId(`apps-app-${appId}`);
}

function detail(): HTMLElement {
  return screen.getByTestId('apps-app-detail');
}

/** Picks an app the way a member does: the overlay button on its card. */
async function selectApp(
  user: ReturnType<typeof userEvent.setup>,
  appId: string,
): Promise<void> {
  const label = `${appId.charAt(0).toUpperCase()}${appId.slice(1)}`;
  await user.click(
    within(card(appId)).getByRole('button', { name: `Select ${label}` }),
  );
}

function appState(appId: string): string | null {
  return (
    card(appId)
      .querySelector('[data-app-state]')
      ?.getAttribute('data-app-state') ?? null
  );
}

describe('OrganizationAppsPage (#7842)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.orgSlug = 'acme';
    window.localStorage.clear();
    mocks.role = 'owner';
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    mocks.brand.selectedBrand = { slug: 'moonrise' };
    mocks.brand.settings = {
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: true,
      moduleOverrides: { storyboard: true, turbo: true },
    };
    mocks.brand.settingsLoading = false;
    mocks.flags = RELEASED_FLAGS;
    mocks.installed.installedAppIds = ['turbo'];
    mocks.installed.pendingAppIds = [];
    mocks.installed.status = 'ready';
    mocks.install.mockResolvedValue(true);
    mocks.uninstall.mockResolvedValue(true);
  });

  it('lists released apps for customers and omits unreleased ones', () => {
    render(<OrganizationAppsPage />);

    expect(
      screen
        .getAllByTestId(/^apps-app-(?!detail)/)
        .map((element) => element.dataset.testid),
    ).toEqual([
      'apps-app-turbo',
      'apps-app-playground',
      'apps-app-newsletter',
      'apps-app-storyboard',
    ]);
  });

  it.each(['owner', 'admin'])('offers an %s both tabs', (role) => {
    mocks.role = role;
    render(<OrganizationAppsPage />);

    expect(screen.getByRole('link', { name: 'My apps' })).toHaveAttribute(
      'href',
      '/acme/~/apps',
    );
    expect(screen.getByRole('link', { name: 'Organization' })).toHaveAttribute(
      'href',
      '/acme/~/apps/organization',
    );
  });

  it('keeps a member on their own apps, with no tabs or settings link', async () => {
    mocks.role = 'user';
    mocks.brand.settings = {
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: true,
      isReleasePreviewEnabled: true,
      moduleOverrides: { turbo: false },
    };
    const user = userEvent.setup();
    render(<OrganizationAppsPage />);

    expect(screen.queryByRole('link', { name: 'Organization' })).toBeNull();
    expect(
      screen.getByText('Choose which apps show in your own sidebar.'),
    ).toBeInTheDocument();
    await selectApp(user, 'turbo');
    expect(detail()).toHaveTextContent('Hidden by your organization.');
    expect(
      within(detail()).queryByRole('link', { name: 'Organization apps' }),
    ).toBeNull();
  });

  it('shows the search and the grid without filters or a view toggle', () => {
    render(<OrganizationAppsPage />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Filters/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^View: / })).toBeNull();
    expect(screen.getByRole('textbox')).toBeVisible();
    expect(screen.getByTestId('apps-thumbnail-turbo')).toBeInTheDocument();
  });

  it('groups installed apps above the ones left to add, each with its description', () => {
    render(<OrganizationAppsPage />);

    expect(
      within(screen.getByTestId('apps-section-installed')).getAllByTestId(
        /^apps-app-/,
      ),
    ).toHaveLength(1);
    expect(
      within(screen.getByTestId('apps-section-installed')).getByText(
        'Create content in bulk from one brief.',
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('apps-section-available')).getByText(
        'Plan a story scene by scene, then generate it.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('apps-app-detail')).toBeNull();
  });

  it('opens the selected app in the right sidebar and closes it again', async () => {
    const user = userEvent.setup();
    render(<OrganizationAppsPage />);
    await selectApp(user, 'storyboard');

    expect(detail()).toHaveTextContent(
      'Break an idea into scenes and shots, review the plan',
    );
    expect(detail()).toHaveTextContent('Turn a brief into scenes and shots');
    expect(
      within(card('storyboard')).getByRole('button', {
        name: 'Storyboard, selected',
      }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(card('turbo')).getByRole('button', {
        name: 'Select Turbo',
      }),
    ).toHaveAttribute('aria-pressed', 'false');

    await selectApp(user, 'turbo');
    expect(detail()).toHaveTextContent('Queue a batch of images and videos');
    expect(within(detail()).queryByText(/Break an idea/)).toBeNull();
  });

  it('narrows the list with the search box', async () => {
    const user = userEvent.setup();
    render(<OrganizationAppsPage />);

    await user.type(screen.getByPlaceholderText('Search apps'), 'story');

    expect(
      screen
        .getAllByTestId(/^apps-app-(?!detail)/)
        .map((element) => element.dataset.testid),
    ).toEqual(['apps-app-storyboard']);

    await user.clear(screen.getByPlaceholderText('Search apps'));
    await user.type(screen.getByPlaceholderText('Search apps'), 'zzzz');

    expect(screen.queryAllByTestId(/^apps-app-(?!detail)/)).toHaveLength(0);
    expect(screen.getByTestId('apps-empty')).toHaveTextContent(
      'No apps match your search.',
    );
  });

  it('lists every native app for an organization on release preview', () => {
    mocks.brand.settings = {
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: true,
      isReleasePreviewEnabled: true,
      moduleOverrides: {},
    };
    render(<OrganizationAppsPage />);

    expect(screen.getAllByTestId(/^apps-app-(?!detail)/)).toHaveLength(9);
  });

  it('opens an installed app and installs one that is not installed', async () => {
    const user = userEvent.setup();
    render(<OrganizationAppsPage />);

    expect(
      within(card('turbo')).getByRole('link', {
        name: 'Open Turbo',
      }),
    ).toHaveAttribute('href', '/acme/moonrise/turbo');
    await selectApp(user, 'storyboard');
    await user.click(
      within(detail()).getByRole('button', {
        name: 'Add Storyboard',
      }),
    );
    expect(mocks.install).toHaveBeenCalledWith('storyboard');
  });

  it('opens through the organization route when no brand is selected', () => {
    mocks.brand.selectedBrand = undefined;
    render(<OrganizationAppsPage />);
    expect(screen.getByRole('link', { name: 'Open Turbo' })).toHaveAttribute(
      'href',
      '/acme/~/turbo',
    );
  });

  it('explains a failed install without showing the app as installed', async () => {
    mocks.install.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<OrganizationAppsPage />);

    await selectApp(user, 'storyboard');
    await user.click(
      within(detail()).getByRole('button', {
        name: 'Add Storyboard',
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        "Couldn't add Storyboard. Try again.",
      ),
    );
    expect(appState('storyboard')).toBe('not-installed');
  });

  it('shows truthful locked states instead of an install', async () => {
    const user = userEvent.setup();
    mocks.brand.settings = {
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: false,
      isReleasePreviewEnabled: true,
      moduleOverrides: { automation: true, turbo: false },
    };
    render(<OrganizationAppsPage />);

    await selectApp(user, 'turbo');
    expect(appState('turbo')).toBe('organization-disabled');
    expect(
      within(detail()).getByRole('button', {
        name: 'Add Turbo',
      }),
    ).toBeDisabled();
    expect(
      within(detail()).getByRole('link', {
        name: 'Organization apps',
      }),
    ).toHaveAttribute('href', '/acme/~/apps/organization');
    await selectApp(user, 'automation');
    expect(appState('automation')).toBe('not-installed');
    expect(
      within(detail()).getByRole('button', {
        name: 'Add Automation',
      }),
    ).toBeEnabled();
  });

  it('does not list apps switched off by the platform', () => {
    mocks.flags = { ...RELEASED_FLAGS, studio: true, storyboard: false };
    render(<OrganizationAppsPage />);

    expect(screen.queryByTestId('apps-app-storyboard')).toBeNull();
    expect(appState('turbo')).toBe('installed');
  });

  it('lists an app once it is released in Admin → Flags', () => {
    mocks.flags = { ...RELEASED_FLAGS, release_clipper: true };
    render(<OrganizationAppsPage />);

    expect(card('clipper')).toBeInTheDocument();
    expect(screen.queryByTestId('apps-app-motion')).toBeNull();
  });

  it('offers the workflow library in the eligible installed Automation preview', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<OrganizationAppsPage />);
    expect(screen.queryByTestId('apps-workflows')).toBeNull();

    mocks.brand.settings = {
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: true,
      isReleasePreviewEnabled: true,
      moduleOverrides: { automation: true },
    };
    mocks.installed.installedAppIds = ['turbo', 'automation'];
    rerender(<OrganizationAppsPage />);
    expect(screen.queryByTestId('apps-workflows')).toBeNull();
    await selectApp(user, 'automation');
    expect(
      within(screen.getByTestId('apps-workflows')).getByRole('link', {
        name: 'Open workflow library',
      }),
    ).toHaveAttribute('href', '/acme/moonrise/automation/workflows/templates');

    mocks.brand.settings = {
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: false,
      isReleasePreviewEnabled: true,
      moduleOverrides: { automation: false },
    };
    rerender(<OrganizationAppsPage />);
    expect(screen.queryByTestId('apps-workflows')).toBeNull();
  });

  it('reports a failed read instead of inventing installations', () => {
    mocks.installed.status = 'error';
    mocks.installed.installedAppIds = [];
    render(<OrganizationAppsPage />);

    expect(
      screen.getByText(
        "Couldn't load your apps. Reload the page to try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('apps-browser')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();
  });

  it('closes details when the search leaves the selection out of the results', async () => {
    const user = userEvent.setup();
    render(<OrganizationAppsPage />);
    await selectApp(user, 'storyboard');
    expect(detail()).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('Search apps'), 'bulk');

    expect(card('turbo')).toBeInTheDocument();
    expect(screen.queryByTestId('apps-app-storyboard')).toBeNull();
    expect(screen.queryByTestId('apps-app-detail')).toBeNull();
  });

  it('shows every app again from the empty state', async () => {
    const user = userEvent.setup();
    render(<OrganizationAppsPage />);

    await user.type(screen.getByPlaceholderText('Search apps'), 'zzzz');
    await user.click(screen.getByRole('button', { name: 'Show all apps' }));

    expect(screen.queryByTestId('apps-empty')).toBeNull();
    expect(screen.getAllByTestId(/^apps-app-(?!detail)/)).toHaveLength(4);
  });

  it('blocks repeat installs and removals while saving', async () => {
    const user = userEvent.setup();
    mocks.installed.pendingAppIds = ['storyboard', 'turbo'];
    render(<OrganizationAppsPage />);
    await user.click(screen.getByRole('button', { name: 'Turbo' }));
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.keyboard('{Escape}');
    await selectApp(user, 'storyboard');
    for (const button of screen.getAllByRole('button', {
      name: 'Add Storyboard',
    })) {
      expect(button).toBeDisabled();
    }
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it('pins an app into the sidebar and reports a failed removal', async () => {
    const user = userEvent.setup();
    mocks.uninstall.mockResolvedValue(false);
    const sidebar = renderHook(() => useSidebarKeptPages());
    render(<OrganizationAppsPage />);
    await user.click(screen.getByRole('button', { name: 'Turbo' }));
    await user.click(screen.getByRole('menuitem', { name: /Pin Turbo/ }));
    expect(sidebar.result.current.turbo).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Turbo' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(mocks.uninstall).toHaveBeenCalledWith('turbo');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't remove Turbo. Try again.",
    );
    expect(appState('turbo')).toBe('pinned');
  });

  it('keeps apps out of the chooser while access/installations are loading', () => {
    mocks.installed.status = 'loading';
    render(<OrganizationAppsPage />);
    expect(
      screen
        .getAllByRole('status', { name: 'Loading app' })
        .find((element) => element.getAttribute('aria-busy') === 'true'),
    ).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByTestId('apps-browser')).toBeNull();
  });

  it('resets selection and ignores an old organization action after switching scope', async () => {
    const user = userEvent.setup();
    let finishInstall: (value: boolean) => void = () => {};
    mocks.install.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finishInstall = resolve;
        }),
    );
    const { rerender } = render(<OrganizationAppsPage />);
    await selectApp(user, 'storyboard');
    await user.click(
      within(detail()).getByRole('button', { name: 'Add Storyboard' }),
    );
    mocks.orgSlug = 'other';
    rerender(<OrganizationAppsPage />);
    await act(async () => finishInstall(false));
    expect(screen.queryByTestId('apps-app-detail')).toBeNull();
    await selectApp(user, 'storyboard');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the approved artwork in the sidebar for every offered app', async () => {
    const user = userEvent.setup();
    mocks.brand.settings = {
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: true,
      isReleasePreviewEnabled: true,
      moduleOverrides: {},
    };
    render(<OrganizationAppsPage />);
    const rows = screen.getAllByTestId(/^apps-app-(?!detail)/);
    expect(rows).toHaveLength(9);
    for (const row of rows) {
      await user.click(within(row).getByRole('button', { name: /^Select / }));
      if (row.dataset.testid === 'apps-app-ads') {
        expect(
          within(detail()).getByText('Review campaign performance'),
        ).toBeVisible();
      } else {
        expect(
          decodeURIComponent(
            within(detail()).getByRole('img').getAttribute('src') ?? '',
          ),
        ).toContain('/app-catalog/');
      }
    }
  });
});
