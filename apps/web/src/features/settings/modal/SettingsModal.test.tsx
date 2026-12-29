// @vitest-environment jsdom
import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { Dialog, DialogContent, DialogTitle } from '@ui/primitives/dialog';
import { type ReactNode, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsModalTrail } from './settings-modal-trail.context';

const modal = vi.hoisted(() => ({
  hasDialog: false,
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

const access = vi.hoisted(() => ({
  pages: {} as Record<string, string>,
}));
vi.mock('@/features/settings/access/use-settings-page-access', () => ({
  useSettingsPageAccess: () => ({ isManager: false, pages: access.pages }),
}));

const scope = vi.hoisted(() => ({
  brandSlug: 'moonrise' as string | undefined,
  canUseAllOrganizations: false,
  isAllOrganizations: false,
  orgSlug: 'acme' as string | undefined,
  setAllOrganizations: vi.fn(),
}));

const switching = vi.hoisted(() => ({
  brands: [] as object[],
  isSwitching: false,
  openConfirm: vi.fn(),
  organizations: [] as object[],
  selectBrand: vi.fn(),
  selectOrganization: vi.fn(),
}));

const ACME = { id: 'org-1', label: 'Acme Studio', logoUrl: null, slug: 'acme' };
const NORTH = { id: 'org-2', label: 'North', logoUrl: null, slug: 'north' };
const brandOf = (id: string, label: string, organizationId = 'org-1') => ({
  id,
  label,
  logoUrl: null,
  organization: { id: organizationId },
  slug: label.toLowerCase(),
});
const MOONRISE = brandOf('brand-1', 'Moonrise');
const SUNSET = brandOf('brand-2', 'Sunset');

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ brandSlug: scope.brandSlug, orgSlug: scope.orgSlug }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ selectedBrand: { label: 'Moonrise', logoUrl: null } }),
}));

vi.mock('@/components/menus/scope-switcher/use-organization-switch', () => ({
  useOrganizationSwitch: () => ({
    activeOrganization: switching.organizations[0],
    isLoading: false,
    isSwitching: switching.isSwitching,
    organizations: switching.organizations,
    selectOrganization: switching.selectOrganization,
  }),
}));

vi.mock('@/components/menus/scope-switcher/use-brand-switch', () => ({
  useBrandSwitch: () => ({
    activeBrand: switching.brands[0],
    brands: switching.brands,
    refreshLogos: vi.fn(),
    selectBrand: switching.selectBrand,
  }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: switching.openConfirm }) }),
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
  const { UnsavedChanges } = await import(
    '@/features/settings/components/UnsavedChanges'
  );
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
          <UnsavedChanges isDirty={draft !== ''} />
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
      {modal.hasDialog ? <ConnectDialog /> : null}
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

function ConnectDialog() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button onClick={() => setIsOpen(true)} type="button">
        Connect
      </button>
      <Dialog onOpenChange={setIsOpen} open={isOpen}>
        <DialogContent>
          <DialogTitle>Connect an account</DialogTitle>
        </DialogContent>
      </Dialog>
    </>
  );
}

describe('SettingsModal', () => {
  beforeEach(() => {
    modal.hasDialog = false;
    modal.hasSelectedRow = false;
    modal.hasSubPage = false;
    modal.runtimeStatus = 'web';
    access.pages = {};
    modal.onBack.mockReset();
    modal.close.mockReset();
    modal.select.mockReset();
    modal.pageId = 'organization/general';
    scope.brandSlug = 'moonrise';
    scope.canUseAllOrganizations = false;
    scope.isAllOrganizations = false;
    scope.orgSlug = 'acme';
    scope.setAllOrganizations.mockReset();
    Element.prototype.scrollIntoView = vi.fn();
    switching.brands = [MOONRISE];
    switching.isSwitching = false;
    switching.openConfirm.mockReset();
    switching.organizations = [ACME];
    switching.selectBrand.mockReset();
    switching.selectOrganization.mockReset().mockResolvedValue(true);
  });

  const menu = () => within(screen.getByTestId('settings-modal-menu'));

  it('shows a dialog of a page in place of the page, with Back', async () => {
    modal.hasDialog = true;
    modal.pageId = 'organization/api-keys';
    render(<SettingsModal />);
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));

    const title = screen.getByRole('heading', { name: 'Connect an account' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByTestId('settings-modal')).toContainElement(title);
    expect(screen.getByTestId('settings-modal-page')).not.toContainElement(
      title,
    );
    expect(screen.getByTestId('page-stub').closest('[inert]')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByText('Connect an account')).not.toBeInTheDocument();
    expect(screen.getByTestId('page-stub').closest('[inert]')).toBeNull();
    expect(modal.close).not.toHaveBeenCalled();
  });

  it('renders nothing while closed', () => {
    modal.pageId = null;
    render(<SettingsModal />);

    expect(screen.queryByTestId('settings-modal')).not.toBeInTheDocument();
  });

  it("leaves a customer's settings to their own window", () => {
    modal.pageId = 'customer/apps';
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

  it('leaves refused pages out of the menu and its search', () => {
    access.pages = {
      'organization/memory': 'refused',
      'organization/referrals': 'refused',
    };
    render(<SettingsModal />);
    for (const name of ['Memory', 'Affiliates']) {
      expect(menu().queryByRole('button', { name })).toBeNull();
    }
    expect(menu().getByRole('button', { name: 'Integrations' })).toBeVisible();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search settings' }), {
      target: { value: 'memory' },
    });
    expect(menu().queryByRole('button', { name: 'Memory' })).toBeNull();
    expect(menu().getByText(/memory/)).toBeVisible();
  });

  it('keeps both entries while access is not known yet', () => {
    access.pages = {
      'organization/memory': 'pending',
      'organization/referrals': 'pending',
    };
    render(<SettingsModal />);
    for (const name of ['Memory', 'Affiliates']) {
      expect(menu().getByRole('button', { name })).toBeVisible();
    }
  });

  it('still opens a refused page from a direct link', async () => {
    access.pages = { 'organization/memory': 'refused' };
    modal.pageId = 'organization/memory';
    render(<SettingsModal />);
    expect(await screen.findByTestId('page-stub')).toHaveTextContent(
      'organization:memory',
    );
    expect(screen.getByTestId('settings-modal-title')).toHaveTextContent(
      'Memory',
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

  describe('switching from the top of the menu', () => {
    const openSwitcher = () =>
      fireEvent.click(screen.getByTestId('settings-scope-switcher'));
    // A row's name starts with its avatar's initials.
    const option = (label: string) =>
      screen.findByRole('option', { name: (name) => name.endsWith(label) });

    it.each([
      ['organization/general', 'Acme Studio'],
      ['brand/profile', 'Moonrise'],
      ['personal/help', 'Sam Doe'],
    ])('is a plain label on %s with nowhere else to go', (pageId, label) => {
      modal.pageId = pageId;
      render(<SettingsModal />);

      expect(screen.getByTestId('modal-context-label')).toHaveTextContent(
        label,
      );
      expect(screen.queryByTestId('settings-scope-switcher')).toBeNull();
    });

    it('keeps the account a label for a member of several organizations', () => {
      switching.organizations = [ACME, NORTH];
      switching.brands = [MOONRISE, SUNSET];
      modal.pageId = 'personal/help';
      render(<SettingsModal />);

      expect(screen.queryByTestId('settings-scope-switcher')).toBeNull();
    });

    it('moves to another organization and shows no page until it arrives', async () => {
      switching.organizations = [ACME, NORTH];
      scope.canUseAllOrganizations = true;
      modal.pageId = 'organization/members';
      const { rerender } = render(<SettingsModal />);
      await screen.findByTestId('page-stub');

      openSwitcher();
      expect(await option('Acme Studio')).toHaveAttribute(
        'aria-current',
        'true',
      );
      fireEvent.click(await option('North'));

      expect(switching.selectOrganization).toHaveBeenCalledWith('org-2');
      expect(scope.setAllOrganizations).toHaveBeenCalledWith(false);
      await waitFor(() => expect(screen.queryByTestId('page-stub')).toBeNull());
      expect(screen.getByTestId('settings-scope-switcher')).toBeDisabled();

      scope.orgSlug = 'north';
      switching.organizations = [NORTH, ACME];
      rerender(<SettingsModal />);
      expect(await screen.findByTestId('page-stub')).toHaveTextContent(
        /^organization:members$/,
      );
      expect(screen.getByTestId('modal-context-label')).toHaveTextContent(
        'North',
      );
    });

    it('brings the page back when the switch fails', async () => {
      switching.organizations = [ACME, NORTH];
      switching.selectOrganization.mockResolvedValue(false);
      render(<SettingsModal />);
      openSwitcher();
      fireEvent.click(await option('North'));

      expect(await screen.findByTestId('page-stub')).toHaveTextContent(
        /^organization:general$/,
      );
      expect(screen.getByTestId('settings-scope-switcher')).toBeEnabled();
    });

    it('offers All organizations beside them, never beside brands', async () => {
      switching.organizations = [ACME, NORTH];
      switching.brands = [MOONRISE, SUNSET];
      scope.canUseAllOrganizations = true;
      render(<SettingsModal />);
      openSwitcher();
      fireEvent.click(await option('All organizations (2)'));
      expect(scope.setAllOrganizations).toHaveBeenCalledWith(true);
      expect(switching.selectOrganization).not.toHaveBeenCalled();

      cleanup();
      modal.pageId = 'brand/profile';
      render(<SettingsModal />);
      openSwitcher();
      await option('Sunset');
      expect(screen.queryByRole('option', { name: /^All/ })).toBeNull();
    });

    it("lists only this organization's brands the member can open", async () => {
      switching.brands = [
        MOONRISE,
        SUNSET,
        brandOf('brand-9', 'Comet', 'org-2'),
      ];
      modal.pageId = 'brand/profile';
      render(<SettingsModal />);
      openSwitcher();

      await option('Sunset');
      expect(
        screen.getAllByRole('option').map((row) => row.textContent),
      ).toEqual([
        expect.stringContaining('Moonrise'),
        expect.stringContaining('Sunset'),
      ]);
      fireEvent.click(await option('Sunset'));
      expect(switching.selectBrand).toHaveBeenCalledWith('brand-2');
      await waitFor(() => expect(screen.queryByTestId('page-stub')).toBeNull());
    });

    it('asks before a switch, a menu row or closing loses an unsaved edit', async () => {
      switching.brands = [MOONRISE, SUNSET];
      modal.pageId = 'brand/profile';
      render(<SettingsModal />);
      fireEvent.change(await screen.findByRole('textbox', { name: 'Draft' }), {
        target: { value: 'Moonrise tagline' },
      });

      openSwitcher();
      fireEvent.click(await option('Sunset'));
      fireEvent.click(menu().getByRole('button', { name: 'Links' }));
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));

      expect(switching.openConfirm).toHaveBeenCalledTimes(3);
      expect(switching.selectBrand).not.toHaveBeenCalled();
      expect(modal.select).not.toHaveBeenCalled();
      expect(modal.close).not.toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveValue(
        'Moonrise tagline',
      );

      act(() => switching.openConfirm.mock.calls[0][0].onConfirm());
      expect(switching.selectBrand).toHaveBeenCalledWith('brand-2');
    });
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
