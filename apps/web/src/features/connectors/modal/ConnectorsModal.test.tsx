// @vitest-environment jsdom
import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorsModalTrail } from './connectors-modal-trail.context';

function SubPageStub() {
  return (
    <ConnectorsModalTrail
      onBack={modal.onBack}
      trail={[{ label: 'Connect account' }]}
    />
  );
}

const modal = vi.hoisted(() => ({
  close: vi.fn(),
  section: 'socials' as string | null,
  select: vi.fn(),
  onBack: vi.fn(),
  selectedRow: false,
  subPage: false,
}));

vi.mock('./use-connectors-modal', () => ({
  useConnectorsModal: () => ({
    close: modal.close,
    open: vi.fn(),
    section: modal.section,
    select: modal.select,
  }),
}));

const scope = vi.hoisted(() => ({
  brandSlug: 'moonrise' as string,
  canUseAllOrganizations: false,
  isAllOrganizations: false,
  setAllOrganizations: vi.fn(),
}));

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ brandSlug: scope.brandSlug }),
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

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

// A section is a page: it fills the dialog's page header through SectionTopbar.
vi.mock('next/dynamic', () => ({
  default: () => {
    return function DynamicStub() {
      return (
        <>
          <SectionTopbar
            actions={<button type="button">Filters</button>}
            title="Socials"
          />
          <div data-testid="section-stub" />
          {modal.subPage ? <SubPageStub /> : null}
          {modal.selectedRow ? (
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
      );
    };
  },
}));

vi.mock('@app-i18n/AppPageIntlProvider', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@app/(protected)/[orgSlug]/~/connectors/connectors-shell', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@/components/menus/item/MenuItem', () => ({
  default: ({
    isActive,
    label,
    onClick,
  }: {
    isActive?: boolean;
    label: string;
    onClick?: () => void;
  }) => (
    <li>
      <button
        aria-current={isActive ? 'page' : undefined}
        onClick={onClick}
        type="button"
      >
        {label}
      </button>
    </li>
  ),
}));

import ConnectorsModal from './ConnectorsModal';

describe('ConnectorsModal', () => {
  beforeEach(() => {
    modal.close.mockReset();
    modal.select.mockReset();
    modal.section = 'socials';
    modal.onBack.mockReset();
    modal.selectedRow = false;
    modal.subPage = false;
    scope.brandSlug = 'moonrise';
    scope.canUseAllOrganizations = false;
    scope.isAllOrganizations = false;
    scope.setAllOrganizations.mockReset();
  });

  it('renders nothing while no section is open', () => {
    modal.section = null;
    render(<ConnectorsModal />);

    expect(screen.queryByTestId('connectors-modal')).toBeNull();
  });

  it('lists every section with the open one current and switches on click', () => {
    modal.section = 'agents';
    render(<ConnectorsModal />);

    const menu = screen.getByTestId('connectors-modal-menu');
    expect(menu).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Agent connections' }),
    ).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Socials' })).not.toHaveAttribute(
      'aria-current',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Webhooks' }));
    expect(modal.select).toHaveBeenCalledWith('webhooks');
  });

  it('says when the search matches no section', () => {
    render(<ConnectorsModal />);

    fireEvent.change(
      screen.getByRole('textbox', { name: 'Search connectors' }),
      {
        target: { value: 'zzz' },
      },
    );

    expect(
      within(screen.getByTestId('connectors-modal-menu')).getByTestId(
        'empty-state',
      ),
    ).toHaveTextContent('No settings match “zzz”.');
  });

  it('hides the Socials row without a brand in scope', () => {
    scope.brandSlug = '';
    modal.section = 'agents';
    render(<ConnectorsModal />);

    expect(screen.queryByRole('button', { name: 'Socials' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Agent connections' }),
    ).toBeInTheDocument();
  });

  it('opens a Socials link on Agents when no brand is in scope', () => {
    scope.brandSlug = '';
    modal.section = 'socials';
    render(<ConnectorsModal />);

    expect(
      screen.getByRole('button', { name: 'Agent connections' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  it('names the section once, in the window header, and keeps its controls in the page', () => {
    render(<ConnectorsModal />);

    expect(
      within(screen.getByTestId('connectors-modal-header')).queryByRole(
        'button',
        { name: 'Filters' },
      ),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('connectors-modal-header')).getByTestId(
        'connectors-modal-title',
      ),
    ).toHaveTextContent('Socials');
    const page = within(screen.getByTestId('connectors-modal-page'));
    expect(page.queryByRole('heading', { name: 'Socials' })).toBeNull();
    expect(
      within(page.getByTestId('page-header-controls')).getByRole('button', {
        name: 'Filters',
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('page-header-tools')).toBeEmptyDOMElement();
  });

  it('shows the detail of a selected row inside the modal, not behind it', () => {
    modal.selectedRow = true;
    render(<ConnectorsModal />);

    expect(
      within(screen.getByTestId('connectors-modal-sidebar')).getByText(
        'Row detail',
      ),
    ).toBeInTheDocument();
  });

  it('names the window in the header and the scope in the menu, with no switchers', () => {
    render(<ConnectorsModal />);

    expect(screen.getByTestId('connectors-modal-header')).toHaveTextContent(
      'Connectors',
    );
    expect(screen.getByTestId('modal-context')).toHaveTextContent(
      'ConnectorsMoonrise',
    );
    expect(screen.queryByTestId('modal-scope-switchers')).toBeNull();
  });

  it("names a section's own page in the trail and goes back from the section crumb", () => {
    modal.subPage = true;
    render(<ConnectorsModal />);

    const trail = within(
      within(screen.getByTestId('connectors-modal-header')).getByTestId(
        'connectors-modal-trail',
      ),
    );
    expect(trail.getByText('Connect account')).toHaveAttribute(
      'aria-current',
      'page',
    );
    // The same separator as the rest of the header.
    expect(screen.getByTestId('connectors-modal-trail')).toHaveTextContent(
      'Socials/Connect account',
    );
    fireEvent.click(trail.getByRole('button', { name: 'Socials' }));
    expect(modal.onBack).toHaveBeenCalled();
  });

  it('closes from the dialog close button', () => {
    render(<ConnectorsModal />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(modal.close).toHaveBeenCalled();
  });

  it('filters the menu with the search field', () => {
    render(<ConnectorsModal />);

    fireEvent.change(
      screen.getByRole('textbox', { name: 'Search connectors' }),
      {
        target: { value: 'web' },
      },
    );

    const menu = within(screen.getByTestId('connectors-modal-menu'));
    expect(menu.getByRole('button', { name: 'Webhooks' })).toBeInTheDocument();
    expect(
      menu.queryByRole('button', { name: 'Agent connections' }),
    ).toBeNull();
  });

  it('offers All organizations only to members of several organizations', () => {
    render(<ConnectorsModal />);
    expect(screen.queryByRole('switch')).toBeNull();

    cleanup();
    scope.canUseAllOrganizations = true;
    render(<ConnectorsModal />);
    fireEvent.click(
      screen.getByRole('switch', { name: 'All organizations (2)' }),
    );
    expect(scope.setAllOrganizations).toHaveBeenCalledWith(true);
  });

  it('hides Socials and API keys in All organizations mode and falls back to Providers', () => {
    scope.isAllOrganizations = true;
    modal.section = 'socials';
    render(<ConnectorsModal />);

    const menu = within(screen.getByTestId('connectors-modal-menu'));
    expect(menu.queryByRole('button', { name: 'Socials' })).toBeNull();
    expect(menu.queryByRole('button', { name: 'API keys' })).toBeNull();
    expect(menu.getByRole('button', { name: 'Integrations' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(menu.getByRole('button', { name: 'Webhooks' })).toBeInTheDocument();
  });
});
