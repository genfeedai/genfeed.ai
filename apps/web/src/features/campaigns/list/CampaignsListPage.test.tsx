import { ContentCampaignStatus } from '@genfeedai/contracts';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CampaignsListPage from '@/features/campaigns/list/CampaignsListPage';
import '@testing-library/jest-dom/vitest';

vi.mock('@/features/campaigns/form/CampaignCreateDialog', () => ({
  default: () => <div role="dialog">Campaign setup</div>,
}));

const mockCampaigns = [
  {
    brandId: 'brand-1',
    id: 'cmp-1',
    name: 'Autumn Reveal',
    objective: 'Launch the kit',
    startDate: '2026-09-15T00:00:00.000Z',
    endDate: '2026-10-31T00:00:00.000Z',
    status: ContentCampaignStatus.DRAFT,
  },
];

const mockRefetch = vi.hoisted(() => vi.fn());
const mockUseCampaigns = vi.fn(
  (_options?: { search?: string; sort?: string }) => ({
    campaigns: mockCampaigns,
    isFetching: false,
    isLoading: false,
    refetch: mockRefetch,
    total: 1,
    totalPages: 1,
  }),
);

const mockPageScope = vi.hoisted(() => ({
  current: 'brand' as 'org' | 'brand',
}));

const mockReplace = vi.hoisted(() => vi.fn());
const mockSearchParams = vi.hoisted(() => ({ current: '' }));

vi.mock('@/features/campaigns/hooks/use-campaigns', () => ({
  useCampaigns: (options?: { search?: string; sort?: string }) =>
    mockUseCampaigns(options),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({
    brandId: mockPageScope.current === 'brand' ? 'brand-1' : undefined,
    isReady: true,
    organizationId: 'org-1',
    pageScope: mockPageScope.current,
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brands: [{ id: 'brand-1', label: 'Moonrise' }],
  }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/demo${path}` }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/demo/publishing/campaigns',
  useRouter: () => ({ replace: mockReplace }),
  useSearchParams: () => new URLSearchParams(mockSearchParams.current),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) =>
      namespace === 'ui.listTotals'
        ? translateFromCatalog(namespace)
        : (key: string) => key,
  };
});

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    label,
    leading,
    refresh,
    right,
  }: {
    children: ReactNode;
    label: string;
    leading?: ReactNode;
    refresh?: ReactNode;
    right?: ReactNode;
  }) => (
    <section>
      <h1>{label}</h1>
      {leading}
      {refresh}
      {right}
      {children}
    </section>
  ),
}));

vi.mock('@ui/primitives/badge', () => ({
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

type MockCampaign = (typeof mockCampaigns)[number];

interface MockTableProps {
  columns: Array<{
    header: string;
    key: string;
    render?: (item: MockCampaign) => ReactNode;
  }>;
  emptyLabel?: string;
  getRowLink?: (item: MockCampaign) => { href: string; label: string };
  items: MockCampaign[];
  onSortChange?: (key: string, direction: 'asc' | 'desc') => void;
  sortDirection?: 'asc' | 'desc';
  sortKey?: string;
  rowSidebar?: {
    getTitle: (item: MockCampaign) => string;
    kind: string;
    render: (item: MockCampaign) => ReactNode;
  };
}

const tableProps = vi.hoisted(() => ({
  current: undefined as MockTableProps | undefined,
}));

vi.mock('@ui/display/table/Table', () => ({
  default: (props: MockTableProps) => {
    tableProps.current = props;
    const { columns, emptyLabel, items } = props;
    return (
      <div data-testid="campaigns-table">
        {columns.map((column) => (
          <span key={column.key}>{column.header}</span>
        ))}
        {items.length === 0 ? emptyLabel : null}
        {items.map((item) => (
          <div key={item.id}>
            <span>{item.name}</span>
            {columns.map((column) => (
              <span key={`${item.id}-${column.key}`}>
                {column.render ? column.render(item) : null}
              </span>
            ))}
          </div>
        ))}
      </div>
    );
  },
}));

vi.mock('@ui/navigation/pagination/Pagination', () => ({
  default: ({
    onPageChange,
    totalItems,
    totalLabel,
    totalPages,
  }: {
    onPageChange: (page: number) => void;
    totalItems?: number;
    totalLabel?: string;
    totalPages: number;
  }) => (
    <div>
      <span>{`${totalItems} ${totalLabel}`}</span>
      {totalPages > 1 ? (
        <button type="button" onClick={() => onPageChange(99)}>
          jump-last
        </button>
      ) : null}
    </div>
  ),
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    children,
    asChild,
    ariaLabel,
    onClick,
  }: {
    asChild?: boolean;
    ariaLabel?: string;
    onClick?: () => void;
    children?: ReactNode;
  }) =>
    asChild ? (
      children
    ) : (
      <button aria-label={ariaLabel} type="button" onClick={onClick}>
        {children}
      </button>
    ),
}));

describe('CampaignsListPage', () => {
  beforeEach(() => {
    mockReplace.mockReset();
    mockSearchParams.current = '';
    mockPageScope.current = 'brand';
    mockRefetch.mockReset();
    mockUseCampaigns.mockReturnValue({
      campaigns: mockCampaigns,
      isFetching: false,
      isLoading: false,
      refetch: mockRefetch,
      total: 1,
      totalPages: 1,
    });
  });

  it('reloads the campaigns from the Refresh button', () => {
    render(<CampaignsListPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it('lists campaigns and opens creation in a modal', () => {
    render(<CampaignsListPage />);

    expect(screen.getByText('title')).toBeInTheDocument();
    expect(screen.getByText('Autumn Reveal')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'newCampaign' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText('columns.brand')).not.toBeInTheDocument();
  });

  it('links the name to the campaign page and summarises the row in the sidebar', () => {
    render(<CampaignsListPage />);

    const { getRowLink, rowSidebar } = tableProps.current ?? {};
    expect(getRowLink?.(mockCampaigns[0]).href).toBe(
      '/acme/demo/publishing/campaigns/cmp-1',
    );
    expect(rowSidebar?.kind).toBe('campaign');
    expect(rowSidebar?.getTitle(mockCampaigns[0])).toBe('Autumn Reveal');

    render(<>{rowSidebar?.render(mockCampaigns[0])}</>);
    const summary = screen.getByTestId('table-row-summary');
    expect(summary).toHaveTextContent('Launch the kit');
    expect(
      within(summary).getByRole('link', { name: 'openCampaign' }),
    ).toHaveAttribute('href', '/acme/demo/publishing/campaigns/cmp-1');
  });

  it('identifies the brand on organization-scoped lists', () => {
    mockPageScope.current = 'org';
    render(<CampaignsListPage />);

    expect(screen.getByText('columns.brand')).toBeInTheDocument();
    expect(screen.getByText('Moonrise')).toBeInTheDocument();
  });

  it('counts a single campaign in the singular', () => {
    render(<CampaignsListPage />);

    expect(screen.getByText('1 campaign')).toBeInTheDocument();
  });

  it('clamps pagination to the last page', () => {
    mockUseCampaigns.mockReturnValue({
      campaigns: mockCampaigns,
      isFetching: false,
      isLoading: false,
      refetch: mockRefetch,
      total: 30,
      totalPages: 3,
    });
    render(<CampaignsListPage />);
    screen.getByRole('button', { name: 'jump-last' }).click();
    expect(mockReplace).toHaveBeenCalledWith(
      '/acme/demo/publishing/campaigns?page=3',
      { scroll: false },
    );
  });

  it('searches campaigns by the term in the URL', () => {
    mockSearchParams.current = 'q=autumn';
    render(<CampaignsListPage />);

    expect(mockUseCampaigns).toHaveBeenCalledWith(
      expect.objectContaining({ search: 'autumn' }),
    );
    expect(screen.getByRole('textbox', { name: 'search' })).toHaveValue(
      'autumn',
    );
  });

  it('asks the server for the order a column header set in the URL', () => {
    mockSearchParams.current = 'sort=-name';
    render(<CampaignsListPage />);

    expect(mockUseCampaigns).toHaveBeenCalledWith(
      expect.objectContaining({ sort: 'name: -1' }),
    );
    expect(tableProps.current?.sortKey).toBe('name');
    expect(tableProps.current?.sortDirection).toBe('desc');
  });

  it('writes a clicked column sort to the URL and returns to the first page', () => {
    mockSearchParams.current = 'page=3&q=autumn';
    render(<CampaignsListPage />);

    tableProps.current?.onSortChange?.('status', 'asc');

    expect(mockReplace).toHaveBeenCalledWith(
      '/acme/demo/publishing/campaigns?q=autumn&sort=status',
      { scroll: false },
    );
  });

  it('says nothing matched when a search finds no campaigns', () => {
    mockSearchParams.current = 'q=zzz';
    mockUseCampaigns.mockReturnValue({
      campaigns: [],
      isFetching: false,
      isLoading: false,
      refetch: mockRefetch,
      total: 0,
      totalPages: 1,
    });
    render(<CampaignsListPage />);

    expect(screen.getByText('emptySearch')).toBeInTheDocument();
  });
});
