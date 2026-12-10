// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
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
  isAllOrganizations: false,
  orgSlug: 'acme' as string | undefined,
}));

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ brandSlug: scope.brandSlug, orgSlug: scope.orgSlug }),
}));

vi.mock('@/components/shell/modal-organization-scope.context', () => ({
  ModalOrganizationScopeProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  MultiOrgScopeBanner: () => null,
  useModalOrganizationScope: () => ({
    isAllOrganizations: scope.isAllOrganizations,
  }),
}));

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useHasAppsBeyondDashboard: () => false,
}));

vi.mock('@/components/shell/ModalScopeSwitchers', () => ({
  default: () => <div data-testid="modal-scope-switchers" />,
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
    scope.isAllOrganizations = false;
    scope.orgSlug = 'acme';
  });

  it('renders nothing while closed', () => {
    modal.pageId = null;
    render(<SettingsModal />);

    expect(screen.queryByTestId('settings-modal')).not.toBeInTheDocument();
  });

  it('shows the organization, brand and account pages in one menu', () => {
    render(<SettingsModal />);

    const menu = within(screen.getByTestId('settings-modal-menu'));
    for (const name of ['General', 'Members', 'Profile', 'Help']) {
      expect(menu.getByRole('button', { name })).toBeInTheDocument();
    }
    // Models and Modules have no page here.
    expect(menu.queryByRole('button', { name: 'Models' })).toBeNull();
    expect(menu.queryByRole('button', { name: 'Modules' })).toBeNull();
    expect(screen.getByTestId('page-stub')).toHaveTextContent('general');
  });

  it('puts the organization and brand dropdowns at the left of the controls row', () => {
    render(<SettingsModal />);

    expect(
      within(screen.getByTestId('settings-modal-controls')).getByTestId(
        'modal-scope-switchers',
      ),
    ).toBeInTheDocument();
  });

  it('switches page from the menu', () => {
    render(<SettingsModal />);

    fireEvent.click(
      within(screen.getByTestId('settings-modal-menu')).getByRole('button', {
        name: 'Members',
      }),
    );

    expect(modal.select).toHaveBeenCalledWith('organization/members');
  });

  it('names the open page in the breadcrumb', () => {
    modal.pageId = 'brand/profile';
    render(<SettingsModal />);

    expect(screen.getByTestId('settings-modal-header')).toHaveTextContent(
      'Settings',
    );
    expect(screen.getByTestId('settings-modal-header')).toHaveTextContent(
      'Profile',
    );
    expect(screen.getByTestId('page-stub')).toHaveTextContent('profile');
  });

  it('leaves out brand pages without a brand and opens on the first page for an unknown id', () => {
    scope.brandSlug = undefined;
    modal.pageId = 'brand/profile';
    render(<SettingsModal />);

    expect(
      within(screen.getByTestId('settings-modal-menu')).queryByRole('button', {
        name: 'Profile',
      }),
    ).toBeNull();
    expect(screen.getByTestId('page-stub')).toHaveTextContent('general');
  });

  it('shows only the account pages without an organization', () => {
    scope.brandSlug = undefined;
    scope.orgSlug = undefined;
    modal.pageId = 'organization/general';
    render(<SettingsModal />);

    expect(screen.getByTestId('page-stub')).toHaveTextContent('personal');
  });

  it('hides single-org and brand pages in All organizations mode and falls back to General', () => {
    scope.isAllOrganizations = true;
    modal.pageId = 'organization/members';
    render(<SettingsModal />);

    const menu = within(screen.getByTestId('settings-modal-menu'));
    expect(menu.getByRole('button', { name: 'General' })).toBeInTheDocument();
    expect(menu.queryByRole('button', { name: 'Members' })).toBeNull();
    expect(menu.queryByRole('button', { name: 'Profile' })).toBeNull();
    expect(menu.getByRole('button', { name: 'Help' })).toBeInTheDocument();
    expect(screen.getByTestId('page-stub')).toHaveTextContent('general');
  });
});
