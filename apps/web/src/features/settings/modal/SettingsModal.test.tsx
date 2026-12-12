// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const modal = vi.hoisted(() => ({
  close: vi.fn(),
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

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useHasAppsBeyondDashboard: () => false,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/dynamic', () => ({
  default: (load: () => Promise<unknown>) => {
    void load;
    return function ScopePagesStub({ page }: { page: string }) {
      return <div data-testid="page-stub">{page}</div>;
    };
  },
}));

import SettingsModal from './SettingsModal';

describe('SettingsModal', () => {
  beforeEach(() => {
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

  it("an organization's gear shows only that organization's pages, named by the organization", () => {
    render(<SettingsModal />);

    for (const name of ['General', 'Members']) {
      expect(menu().getByRole('button', { name })).toBeInTheDocument();
    }
    // Brand and account pages belong to their own gear; Models and Modules have no page here.
    for (const name of ['Profile', 'Help', 'Models', 'Modules']) {
      expect(menu().queryByRole('button', { name })).toBeNull();
    }
    expect(screen.getByTestId('modal-context-label')).toHaveTextContent(
      'Acme Studio',
    );
    expect(screen.getByTestId('page-stub')).toHaveTextContent('general');
    expect(screen.getByTestId('page-stub').parentElement).toHaveClass(
      'mx-auto',
      'max-w-4xl',
      'p-5',
      'sm:p-6',
    );
  });

  it("a brand's gear shows only that brand's pages, named by the brand", () => {
    modal.pageId = 'brand/profile';
    render(<SettingsModal />);

    expect(menu().getByRole('button', { name: 'Profile' })).toBeInTheDocument();
    expect(menu().queryByRole('button', { name: 'General' })).toBeNull();
    expect(menu().queryByRole('button', { name: 'Help' })).toBeNull();
    expect(screen.getByTestId('modal-context-label')).toHaveTextContent(
      'Moonrise',
    );
    expect(screen.getByTestId('page-stub')).toHaveTextContent('profile');
  });

  it('the account pages open for the signed-in person', () => {
    modal.pageId = 'personal/help';
    render(<SettingsModal />);

    expect(menu().getByRole('button', { name: 'Help' })).toBeInTheDocument();
    expect(menu().queryByRole('button', { name: 'General' })).toBeNull();
    expect(screen.getByTestId('modal-context-label')).toHaveTextContent(
      'Sam Doe',
    );
  });

  it('keeps the active page, actions and a single close button in the window header', () => {
    modal.pageId = 'brand/profile';
    render(<SettingsModal />);

    const header = within(screen.getByTestId('settings-modal-header'));
    expect(header.getByRole('heading', { name: 'Settings' })).toBeVisible();
    expect(header.getByTestId('settings-modal-title')).toHaveTextContent(
      'Profile',
    );
    expect(
      header.getByTestId('settings-modal-icon-actions'),
    ).toBeInTheDocument();
    const close = screen.getByRole('button', { name: 'Close' });
    expect(header.getByRole('button', { name: 'Close' })).toBe(close);
    fireEvent.click(close);
    expect(modal.close).toHaveBeenCalled();
    expect(screen.queryByTestId('modal-scope-switchers')).toBeNull();
    expect(
      within(screen.getByTestId('settings-modal')).queryByRole('navigation', {
        name: /breadcrumb/i,
      }),
    ).toBeNull();
  });

  it('switches page from the menu', () => {
    render(<SettingsModal />);

    fireEvent.click(menu().getByRole('button', { name: 'Members' }));

    expect(modal.select).toHaveBeenCalledWith('organization/members');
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
    expect(menu().getByText('No settings match “zzz”.')).toBeInTheDocument();
  });

  it('opens a brand link on the organization pages when no brand is in scope', () => {
    scope.brandSlug = undefined;
    modal.pageId = 'brand/profile';
    render(<SettingsModal />);

    expect(menu().queryByRole('button', { name: 'Profile' })).toBeNull();
    expect(screen.getByTestId('page-stub')).toHaveTextContent('general');
  });

  it('shows only the account pages without an organization', () => {
    scope.brandSlug = undefined;
    scope.orgSlug = undefined;
    modal.pageId = 'organization/general';
    render(<SettingsModal />);

    expect(screen.getByTestId('page-stub')).toHaveTextContent('personal');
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

  it('hides single-org pages in All organizations mode and falls back to General', () => {
    scope.canUseAllOrganizations = true;
    scope.isAllOrganizations = true;
    modal.pageId = 'organization/members';
    render(<SettingsModal />);

    expect(menu().getByRole('button', { name: 'General' })).toBeInTheDocument();
    expect(menu().queryByRole('button', { name: 'Members' })).toBeNull();
    expect(screen.getByTestId('page-stub')).toHaveTextContent('general');
  });
});
