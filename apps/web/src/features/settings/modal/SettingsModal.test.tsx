// @vitest-environment jsdom
import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsModalTrail } from './settings-modal-trail.context';

const modal = vi.hoisted(() => ({
  hasSelectedRow: false,
  hasSubPage: false,
  runtimeStatus: 'web',
  close: vi.fn(),
  onBack: vi.fn(),
  pageId: 'organization/general' as string | null,
  select: vi.fn(),
}));

vi.mock('./use-settings-modal', () => ({
  useSettingsModal: () => ({
    close: modal.close,
    open: vi.fn(),
    pageId: modal.pageId,
    select: modal.select,
  }),
}));

const scope = vi.hoisted(() => ({
  brandSlug: 'moonrise' as string | undefined,
  canUseAllOrganizations: false,
  isAllOrganizations: false,
  orgSlug: 'acme' as string | undefined,
  setAllOrganizations: vi.fn(),
}));

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ brandSlug: scope.brandSlug, orgSlug: scope.orgSlug }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ selectedBrand: { label: 'Moonrise', logoUrl: null } }),
}));

vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      confirmedOrganizationId: 'org-1',
      organizations: [{ id: 'org-1', label: 'Acme Studio', logoUrl: null }],
      pendingOrganizationId: null,
    }),
  }),
);

vi.mock('@genfeedai/hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: () => ({ user: { fullName: 'Sam Doe', imageUrl: null } }),
}));

vi.mock('@/components/shell/modal-organization-scope.context', () => {
  const value = () => ({
    canUseAllOrganizations: scope.canUseAllOrganizations,
    isAllOrganizations: scope.isAllOrganizations,
    organizations: [{ id: 'org-1' }, { id: 'org-2' }],
    setAllOrganizations: scope.setAllOrganizations,
  });
  return {
    ModalOrganizationScopeProvider: ({ children }: { children: ReactNode }) => (
      <>{children}</>
    ),
    MultiOrgScopeBanner: () => null,
    useModalOrganizationScope: value,
    useOptionalModalOrganizationScope: value,
  };
});

vi.mock(
  '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context',
  () => ({
    useDesktopRuntimeContext: () => ({
      context: null,
      status: modal.runtimeStatus,
    }),
  }),
);
vi.mock('@genfeedai/config/license', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/license')>()),
  hasOrganizationBillingHint: () => true,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

// Each scope's pages module names its scope, so a test sees which loader ran:
// Brand and Organization share page names such as Usage.
// The brand stub keeps a draft, as a brand's profile form does.
vi.mock('./BrandSettingsPages', async () => {
  const { useState } = await import('react');
  return {
    default: function BrandPagesStub({
      page,
      subpage,
    }: {
      page: string;
      subpage?: string;
    }) {
      const [draft, setDraft] = useState('');
      return (
        <div data-testid="page-stub">
          {subpage ? `brand:${page}:${subpage}` : `brand:${page}`}
          <input
            aria-label="Draft"
            onChange={(event) => setDraft(event.target.value)}
            value={draft}
          />
        </div>
      );
    },
  };
});
vi.mock('./OrganizationSettingsPages', () => ({
  default: ({ page, subpage }: { page: string; subpage?: string }) => (
    <div data-testid="page-stub">
      {['organization', page, subpage].filter(Boolean).join(':')}
    </div>
  ),
}));
vi.mock('./ConnectionSettingsPages', () => ({
  default: ({ page }: { page: string }) => (
    <>
      <div data-testid="page-stub">{`connection:${page}`}</div>
      {modal.hasSubPage ? (
        <SettingsModalTrail
          onBack={modal.onBack}
          trail={[{ label: 'New key' }]}
        />
      ) : null}
      {modal.hasSelectedRow ? (
        <ContextSidebarPanel
          onClose={vi.fn()}
          selection={{
            id: 'row-1',
            kind: 'account',
            origin: 'user',
            title: 'Genfeed',
          }}
        >
          <p>Row detail</p>
        </ContextSidebarPanel>
      ) : null}
    </>
  ),
}));
vi.mock('./PersonalSettingsPages', () => ({
  default: ({ page }: { page: string }) => (
    <div data-testid="page-stub">{`personal:${page}`}</div>
  ),
}));

vi.mock('next/dynamic', async () => {
  const { lazy } = await import('react');
  return {
    default: (load: Parameters<typeof lazy>[0]) => lazy(load),
  };
});

import SettingsModal from './SettingsModal';

describe('SettingsModal', () => {
  beforeEach(() => {
    modal.hasSelectedRow = false;
    modal.hasSubPage = false;
    modal.runtimeStatus = 'web';
    modal.onBack.mockReset();
    modal.close.mockReset();
    modal.select.mockReset();
    modal.pageId = 'organization/general';
    scope.brandSlug = 'moonrise';
    scope.canUseAllOrganizations = false;
    scope.isAllOrganizations = false;
    scope.orgSlug = 'acme';
    scope.setAllOrganizations.mockReset();
  });

  const menu = () => within(screen.getByTestId('settings-modal-menu'));

  it('renders nothing while closed', () => {
    modal.pageId = null;
    render(<SettingsModal />);

    expect(screen.queryByTestId('settings-modal')).not.toBeInTheDocument();
  });

  it.each([
    'organization/agents',
    'organization/credits',
    'personal/personal',
    'personal/notifications',
  ])('insets the bare %s page', async (pageId) => {
    modal.pageId = pageId;
    render(<SettingsModal />);
    const stub = await screen.findByTestId('page-stub');
    expect(stub).toHaveTextContent(pageId.replace('/', ':'));
    expect(stub.parentElement).toHaveClass('p-5', 'sm:p-6');
  });

  it('leaves the inset to a page with its own Container', async () => {
    modal.pageId = 'organization/members';
    render(<SettingsModal />);
    const stub = await screen.findByTestId('page-stub');
    expect(stub).toHaveTextContent('organization:members');
    expect(stub.parentElement).not.toHaveClass('p-5');
  });

  it('opens a page inside a page under its own row', async () => {
    modal.pageId = 'brand/agent/context';
    render(<SettingsModal />);
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      'brand:agent:context',
    );
    expect(screen.getByTestId('settings-modal-title')).toHaveTextContent(
      /^Context$/,
    );
  });

  it.each([
    ['organization/usage/workflow-runs', 'Workflow runs'],
    ['brand/usage/generations', 'Generations'],
    ['brand/agent/receipts', 'Receipts'],
    ['brand/content-rules', 'Content rules'],
  ])('opens %s from its menu row', async (pageId, name) => {
    modal.pageId = pageId.startsWith('brand')
      ? 'brand/profile'
      : 'organization/general';
    render(<SettingsModal />);
    fireEvent.click(menu().getByRole('button', { name }));
    expect(modal.select).toHaveBeenCalledWith(pageId);

    cleanup();
    modal.pageId = pageId;
    render(<SettingsModal />);
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      pageId.replaceAll('/', ':'),
    );
    expect(screen.getByTestId('settings-modal-title')).toHaveTextContent(name);
  });

  it('opens a page inside a page without a row under its parent', async () => {
    modal.pageId = 'brand/brand-kit/setup';
    render(<SettingsModal />);
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      'brand:brand-kit:setup',
    );
    expect(screen.getByTestId('settings-modal-title')).toHaveTextContent(
      'Brand Kit',
    );
  });

  it('opens the trainings under Models', async () => {
    modal.pageId = 'organization/models/trainings';
    render(<SettingsModal />);
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      'organization:models:trainings',
    );
    expect(screen.getByTestId('settings-modal-title')).toHaveTextContent(
      /^Models$/,
    );
  });

  it('offers Credits and Subscription only once the server can take a payment', () => {
    const { rerender } = render(<SettingsModal />);
    const names = ['Credits', 'Subscription'];
    for (const name of names) {
      expect(menu().getByRole('button', { name })).toBeInTheDocument();
    }

    modal.runtimeStatus = 'loading';
    rerender(<SettingsModal key="loading" />);
    for (const name of names) {
      expect(menu().queryByRole('button', { name })).toBeNull();
    }
    expect(
      menu().getByRole('button', { name: 'Overview' }),
    ).toBeInTheDocument();
  });

  it('opens the parent of an unknown page inside a page', async () => {
    modal.pageId = 'brand/agent/nope';
    render(<SettingsModal />);
    expect((await screen.findByTestId('page-stub')).textContent).toBe(
      'brand:agent',
    );
  });

  it('names each brand menu group once', () => {
    modal.pageId = 'brand/profile';
    render(<SettingsModal />);
    expect(menu().getAllByText('Brand')).toHaveLength(1);
  });

  it('lists Apps only while changing all organizations at once', async () => {
    scope.isAllOrganizations = true;
    modal.pageId = 'organization/modules';
    render(<SettingsModal />);
    expect(menu().getByRole('button', { name: 'Apps' })).toBeInTheDocument();
    const page = await screen.findByTestId('page-stub');
    expect(page).toHaveTextContent('organization:modules');
    expect(page.parentElement).toHaveClass('p-5', 'sm:p-6');
  });

  it("an organization's gear shows only that organization's pages, named by the organization", async () => {
    render(<SettingsModal />);

    for (const name of ['General', 'Members']) {
      expect(menu().getByRole('button', { name })).toBeInTheDocument();
    }
    // Brand and account pages belong to their own gear; one organization manages its apps on Apps.
    for (const name of ['Profile', 'Help', 'Apps']) {
      expect(menu().queryByRole('button', { name })).toBeNull();
    }
    expect(screen.getByTestId('modal-context-label')).toHaveTextContent(
      'Acme Studio',
    );
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      /^organization:general$/,
    );
    expect(screen.getByTestId('page-stub').parentElement).toHaveClass(
      'mx-auto',
      'max-w-4xl',
      'p-5',
      'sm:p-6',
    );
  });

  it("a brand's gear shows only that brand's pages, named by the brand", async () => {
    modal.pageId = 'brand/profile';
    render(<SettingsModal />);

    expect(menu().getByRole('button', { name: 'Profile' })).toBeInTheDocument();
    expect(menu().queryByRole('button', { name: 'General' })).toBeNull();
    expect(menu().queryByRole('button', { name: 'Help' })).toBeNull();
    expect(screen.getByTestId('modal-context-label')).toHaveTextContent(
      'Moonrise',
    );
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      /^brand:profile$/,
    );
  });

  it('the account pages open for the signed-in person', async () => {
    modal.pageId = 'personal/help';
    render(<SettingsModal />);

    expect(menu().getByRole('button', { name: 'Help' })).toBeInTheDocument();
    expect(menu().queryByRole('button', { name: 'General' })).toBeNull();
    expect(screen.getByTestId('modal-context-label')).toHaveTextContent(
      'Sam Doe',
    );
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      /^personal:help$/,
    );
  });

  it('loads Usage from the scope that was asked for', async () => {
    modal.pageId = 'brand/usage';
    render(<SettingsModal />);
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      /^brand:usage$/,
    );

    cleanup();
    modal.pageId = 'organization/usage';
    render(<SettingsModal />);
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      /^organization:usage$/,
    );
  });

  it("starts the next brand's page without the last brand's draft", async () => {
    modal.pageId = 'brand/profile';
    const { rerender } = render(<SettingsModal />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Draft' }), {
      target: { value: 'Moonrise tagline' },
    });
    expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveValue(
      'Moonrise tagline',
    );

    scope.brandSlug = 'sunset';
    rerender(<SettingsModal />);

    expect(await screen.findByRole('textbox', { name: 'Draft' })).toHaveValue(
      '',
    );
  });

  it('keeps only the active page and a single close button in the window header, the page actions in the page', () => {
    modal.pageId = 'brand/profile';
    render(<SettingsModal />);

    const header = within(screen.getByTestId('settings-modal-header'));
    expect(header.getByRole('heading', { name: 'Settings' })).toBeVisible();
    expect(header.getByTestId('settings-modal-title')).toHaveTextContent(
      'Profile',
    );
    expect(screen.getByTestId('settings-modal-header')).toHaveTextContent(
      /^Settings\/Profile$/,
    );
    // The page's buttons never sit in the window header.
    expect(header.queryByTestId('settings-modal-icon-actions')).toBeNull();
    expect(header.queryByTestId('page-header-primary')).toBeNull();
    expect(header.queryByTestId('page-header-secondary')).toBeNull();
    expect(header.queryByTestId('page-header-tools')).toBeNull();
    const page = within(screen.getByTestId('settings-modal-page'));
    expect(page.getByTestId('settings-modal-icon-actions')).toBeInTheDocument();
    expect(page.getByTestId('page-header-primary')).toBeInTheDocument();
    const close = screen.getByRole('button', { name: 'Close' });
    expect(header.getByRole('button', { name: 'Close' })).toBe(close);
    fireEvent.click(close);
    expect(modal.close).toHaveBeenCalled();
    expect(screen.queryByTestId('modal-scope-switchers')).toBeNull();
    // No crumbs until a page opens a page of its own.
    expect(screen.getByTestId('settings-modal-trail')).toBeEmptyDOMElement();
  });

  it.each(['agent-connections', 'api-keys', 'integrations', 'webhooks'])(
    'shows what the organization connects on its own page: %s',
    async (page) => {
      modal.pageId = `organization/${page}`;
      render(<SettingsModal />);

      expect(await screen.findByTestId('page-stub')).toHaveTextContent(
        `connection:${page}`,
      );
      expect(menu().getByText('Connections')).toBeInTheDocument();
    },
  );

  it("lists a brand's accounts with its other pages", async () => {
    modal.pageId = 'brand/accounts';
    render(<SettingsModal />);

    expect((await screen.findByTestId('page-stub')).textContent).toBe(
      'brand:accounts',
    );
    expect(screen.getByTestId('settings-modal-title')).toHaveTextContent(
      'Accounts',
    );
  });

  it("names a page's own page in the header and goes back from the page crumb", async () => {
    modal.pageId = 'organization/api-keys';
    modal.hasSubPage = true;
    render(<SettingsModal />);
    await screen.findByTestId('page-stub');

    const trail = within(
      within(screen.getByTestId('settings-modal-header')).getByTestId(
        'settings-modal-trail',
      ),
    );
    expect(trail.getByText('New key')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('settings-modal-trail')).toHaveTextContent(
      'API keys/New key',
    );
    fireEvent.click(trail.getByRole('button', { name: 'API keys' }));
    expect(modal.onBack).toHaveBeenCalled();
  });

  it('shows the detail of a selected row inside the modal, not behind it', async () => {
    modal.pageId = 'organization/webhooks';
    modal.hasSelectedRow = true;
    render(<SettingsModal />);
    await screen.findByTestId('page-stub');

    expect(
      within(screen.getByTestId('settings-modal-sidebar')).getByText(
        'Row detail',
      ),
    ).toBeInTheDocument();
  });

  it('opens the detail of a tapped row over the window on a phone and closes it from its header', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, query }));
    modal.pageId = 'organization/webhooks';
    modal.hasSelectedRow = true;
    render(<SettingsModal />);
    await screen.findByTestId('page-stub');

    // jsdom lays nothing out, so the layout is read from the breakpoint
    // classes; the phone browser spec for members covers the real layout.
    const sidebar = screen.getByTestId('settings-modal-sidebar');
    await waitFor(() =>
      expect(sidebar).toHaveClass('max-md:flex', 'max-md:inset-0'),
    );
    fireEvent.click(within(sidebar).getByTestId('context-sidebar-close'));
    expect(sidebar).not.toHaveClass('max-md:flex');
    vi.unstubAllGlobals();
  });

  it('switches page from the menu', () => {
    render(<SettingsModal />);

    fireEvent.click(menu().getByRole('button', { name: 'Members' }));

    expect(modal.select).toHaveBeenCalledWith('organization/members');
  });

  it('opens as the fixed content window, raised over the page behind it', () => {
    render(<SettingsModal />);

    const frame = screen.getByTestId('settings-modal');
    expect(frame).toHaveClass(
      'h-[min(760px,88dvh)]',
      'max-w-[min(1120px,calc(100vw-2rem))]',
      'bg-muted',
    );
    expect(frame).not.toHaveClass('bg-background', 'h-[90vh]');
  });

  it('stacks the menu over the page on a phone and keeps the column on a desktop', () => {
    render(<SettingsModal />);

    // jsdom lays nothing out, so the layout is read from the breakpoint
    // classes. The page stays the same element at every width, which is what
    // keeps the open page selected across a resize.
    const frame = screen.getByTestId('settings-modal');
    const header = screen.getByTestId('settings-modal-header');
    const aside = screen.getByTestId('settings-modal-menu');
    // DOM order keeps the close button above the menu on a phone.
    expect([...frame.children].slice(0, 2)).toEqual([header, aside]);
    expect(frame).toHaveClass(
      'grid',
      'grid-rows-[auto_auto_minmax(0,1fr)]',
      'md:grid-cols-[16rem_minmax(0,1fr)]',
    );
    // From md up the menu runs the full height; the header sits over the page.
    expect(aside).toHaveClass(
      'max-md:max-h-[35dvh]',
      'md:col-start-1',
      'md:row-span-2',
    );
    expect(header).toHaveClass('md:col-start-2', 'md:row-start-1');
    expect(screen.getByTestId('settings-modal-page')).toHaveClass(
      'min-h-0',
      'min-w-0',
      'flex-1',
    );
    // The page's buttons wrap in their toolbar, so a long label never pushes
    // them off the window.
    expect(screen.getByTestId('page-toolbar')).toHaveClass('flex-wrap');
    expect(screen.getByTestId('page-header-primary')).toHaveClass('flex-wrap');
  });

  it('filters the menu with the search field', () => {
    render(<SettingsModal />);

    fireEvent.change(screen.getByRole('textbox', { name: 'Search settings' }), {
      target: { value: 'mem' },
    });

    expect(menu().getByRole('button', { name: 'Members' })).toBeInTheDocument();
    expect(menu().queryByRole('button', { name: 'General' })).toBeNull();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search settings' }), {
      target: { value: 'zzz' },
    });
    expect(menu().getByTestId('empty-state')).toHaveTextContent(
      'No settings match “zzz”.',
    );
  });

  it('opens a brand link on the organization pages when no brand is in scope', async () => {
    scope.brandSlug = undefined;
    modal.pageId = 'brand/profile';
    render(<SettingsModal />);

    expect(menu().queryByRole('button', { name: 'Profile' })).toBeNull();
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      /^organization:general$/,
    );
  });

  it('shows only the account pages without an organization', async () => {
    scope.brandSlug = undefined;
    scope.orgSlug = undefined;
    modal.pageId = 'organization/general';
    render(<SettingsModal />);

    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      /^personal:personal$/,
    );
  });

  it('offers All organizations on the organization pages only for members of several', () => {
    render(<SettingsModal />);
    expect(screen.queryByRole('switch')).toBeNull();

    cleanup();
    scope.canUseAllOrganizations = true;
    render(<SettingsModal />);
    fireEvent.click(
      screen.getByRole('switch', { name: 'All organizations (2)' }),
    );
    expect(scope.setAllOrganizations).toHaveBeenCalledWith(true);

    cleanup();
    modal.pageId = 'brand/profile';
    render(<SettingsModal />);
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('hides single-org pages in All organizations mode and falls back to General', async () => {
    scope.canUseAllOrganizations = true;
    scope.isAllOrganizations = true;
    modal.pageId = 'organization/members';
    render(<SettingsModal />);

    expect(menu().getByRole('button', { name: 'General' })).toBeInTheDocument();
    expect(menu().queryByRole('button', { name: 'Members' })).toBeNull();
    expect(menu().queryByRole('button', { name: 'API keys' })).toBeNull();
    expect(
      menu().getByRole('button', { name: 'Webhooks' }),
    ).toBeInTheDocument();
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      /^organization:general$/,
    );
  });
});
