import {
  ContextSidebarPanel,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminSidePanel from './AdminSidePanel';
import SidePanelProvider from './SidePanelProvider';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({ usePathname: () => '/admin/roles' }));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: '',
    isBrandScopeResolved: false,
    organizationId: '',
  }),
}));
vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useOrganizationAppAvailability: () => ({
    appIds: new Set(),
    isPending: false,
  }),
}));
vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useCanReadBrandData: () => true }),
);

function renderAdmin(page: ReactNode) {
  return render(
    <ContextSidebarProvider>
      <SidePanelProvider isAdmin isHosted>
        <AdminSidePanel>{page}</AdminSidePanel>
      </SidePanelProvider>
    </ContextSidebarProvider>,
  );
}

describe('AdminSidePanel', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      matches: false,
      media: query,
      removeEventListener: vi.fn(),
    }));
  });

  it('shows the selected record in Details, with nothing else to open', () => {
    renderAdmin(
      <ContextSidebarPanel
        selection={{
          id: 'role-1',
          kind: 'record',
          origin: 'user',
          title: 'Admin role',
        }}
      >
        <p>Role detail</p>
      </ContextSidebarPanel>,
    );

    expect(screen.getByRole('complementary')).toHaveStyle({ width: '400px' });
    expect(screen.getByTestId('context-sidebar-outlet')).toHaveTextContent(
      'Role detail',
    );
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName(
      'Admin role',
    );
    expect(screen.queryByRole('button', { name: 'Open a Tab' })).toBeNull();
  });

  it('stays closed until a row is picked', () => {
    renderAdmin(<p>Roles</p>);

    const rail = screen.getByRole('complementary', { hidden: true });
    expect(rail).toHaveStyle({ width: '0px' });
    expect(rail).toHaveAttribute('inert');
    expect(screen.getByText('Roles')).toBeVisible();
  });
});
