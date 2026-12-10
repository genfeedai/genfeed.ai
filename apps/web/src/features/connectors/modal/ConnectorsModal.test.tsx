// @vitest-environment jsdom
import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { fireEvent, render, screen, within } from '@testing-library/react';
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
  isAllOrganizations: false,
}));

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ brandSlug: scope.brandSlug }),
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

vi.mock('@/components/shell/ModalScopeSwitchers', () => ({
  default: () => <div data-testid="modal-scope-switchers" />,
}));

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
    scope.isAllOrganizations = false;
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
    expect(screen.getByRole('button', { name: 'Agents' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Socials' })).not.toHaveAttribute(
      'aria-current',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Webhooks' }));
    expect(modal.select).toHaveBeenCalledWith('webhooks');
  });

  it('hides the Socials row without a brand in scope', () => {
    scope.brandSlug = '';
    modal.section = 'agents';
    render(<ConnectorsModal />);

    expect(screen.queryByRole('button', { name: 'Socials' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Agents' })).toBeInTheDocument();
  });

  it('opens a Socials link on Agents when no brand is in scope', () => {
    scope.brandSlug = '';
    modal.section = 'socials';
    render(<ConnectorsModal />);

    expect(screen.getByRole('button', { name: 'Agents' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it("puts a section's controls in its page, never in the modal header", () => {
    render(<ConnectorsModal />);

    expect(
      within(screen.getByTestId('connectors-modal-header')).queryByRole(
        'button',
        { name: 'Filters' },
      ),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('connectors-modal-page')).getByTestId(
        'connectors-modal-controls',
      ),
    ).toBeInTheDocument();

    expect(
      within(screen.getByTestId('page-header-controls')).getByRole('button', {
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

  it('shows where the person is in the header breadcrumb', () => {
    render(<ConnectorsModal />);

    const header = within(screen.getByTestId('connectors-modal-header'));
    expect(header.getByRole('navigation')).toHaveTextContent(
      'ConnectorsSocials',
    );
    expect(header.getByText('Socials')).toHaveAttribute('aria-current', 'page');
  });

  it("names a section's own page in the breadcrumb and goes back from the section crumb", () => {
    modal.subPage = true;
    render(<ConnectorsModal />);

    const header = within(screen.getByTestId('connectors-modal-header'));
    expect(header.getByText('Connect account')).toHaveAttribute(
      'aria-current',
      'page',
    );
    fireEvent.click(header.getByRole('button', { name: 'Socials' }));
    expect(modal.onBack).toHaveBeenCalled();
  });

  it('closes from the dialog close button', () => {
    render(<ConnectorsModal />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(modal.close).toHaveBeenCalled();
  });

  it('puts the organization and brand dropdowns at the left of the controls row', () => {
    render(<ConnectorsModal />);

    expect(
      within(screen.getByTestId('connectors-modal-controls')).getByTestId(
        'modal-scope-switchers',
      ),
    ).toBeInTheDocument();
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
