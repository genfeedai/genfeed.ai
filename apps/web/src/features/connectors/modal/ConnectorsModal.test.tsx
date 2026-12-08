// @vitest-environment jsdom
import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { fireEvent, render, screen, within } from '@testing-library/react';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const modal = vi.hoisted(() => ({
  close: vi.fn(),
  section: 'socials' as string | null,
  select: vi.fn(),
  selectedRow: false,
}));

vi.mock('./use-connectors-modal', () => ({
  useConnectorsModal: () => ({
    close: modal.close,
    open: vi.fn(),
    section: modal.section,
    select: modal.select,
  }),
}));

const scope = vi.hoisted(() => ({ brandSlug: 'moonrise' as string }));

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ brandSlug: scope.brandSlug }),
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

// The real header's slots, as plain elements that report themselves.
vi.mock('@/components/layouts/app/PageHeader', () => ({
  default: ({
    onControlsElement,
    onIconActionsElement,
    onPrimaryElement,
    onSecondaryElement,
    onTitleElement,
    onToolsElement,
  }: Record<string, (element: HTMLElement | null) => void>) => (
    <div data-testid="page-header">
      <div ref={onTitleElement} />
      <div ref={onIconActionsElement} />
      <div ref={onSecondaryElement} />
      <div data-testid="page-header-controls" ref={onControlsElement} />
      <div ref={onPrimaryElement} />
      <div data-testid="page-header-tools" ref={onToolsElement} />
    </div>
  ),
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
    modal.selectedRow = false;
    scope.brandSlug = 'moonrise';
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

  it("puts a section's controls on the title row of the dialog header when it has no search", () => {
    render(<ConnectorsModal />);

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

  it('closes from the dialog close button', () => {
    render(<ConnectorsModal />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(modal.close).toHaveBeenCalled();
  });
});
