import {
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type { AutoPaginationProps } from '@props/ui/navigation/pagination.props';
import type { AgentCampaign } from '@services/automation/agent-campaigns.service';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentCampaignsPage from '@/features/agents/campaigns/AgentCampaignsPage';
import type {
  UseAgentCampaignsOptions,
  UseAgentCampaignsReturn,
} from '@/features/agents/hooks/agent-campaigns/use-agent-campaigns';
import '@testing-library/jest-dom/vitest';

const campaignDefaults = {
  organizationId: 'org-1',
  userId: 'user-1',
  createdAt: '2026-03-01T00:00:00Z',
  updatedAt: '2026-03-01T00:00:00Z',
};

const mockCampaigns: AgentCampaign[] = [
  {
    ...campaignDefaults,
    agents: ['agent-1', 'agent-2'],
    brief: 'Launch sequence',
    creditsAllocated: 1000,
    creditsUsed: 320,
    id: 'campaign-1',
    label: 'Spring Launch',
    nextOrchestratedAt: '2026-04-03T12:00:00Z',
    orchestrationEnabled: true,
    orchestrationIntervalHours: 12,
    startDate: '2026-03-31',
    status: 'active' as const,
  },
  {
    ...campaignDefaults,
    agents: ['agent-3'],
    brief: 'Draft program',
    creditsAllocated: 500,
    creditsUsed: 0,
    id: 'campaign-2',
    label: 'Summer Draft',
    orchestrationEnabled: false,
    orchestrationIntervalHours: 24,
    startDate: '2026-05-01',
    status: 'draft' as const,
  },
  {
    ...campaignDefaults,
    agents: ['agent-4'],
    brief: 'Paused program',
    creditsAllocated: 800,
    creditsUsed: 200,
    id: 'campaign-3',
    label: 'Autumn Pause',
    orchestrationEnabled: false,
    startDate: '2026-06-01',
    status: 'paused' as const,
  },
  {
    ...campaignDefaults,
    agents: ['agent-5', 'agent-6', 'agent-7'],
    brief: 'Out of credits',
    creditsAllocated: 400,
    creditsUsed: 400,
    id: 'campaign-4',
    label: 'Winter Spend',
    orchestrationEnabled: true,
    startDate: '2026-07-01',
    status: 'active' as const,
  },
];

const mockUseAgentCampaigns = vi.fn(
  (_options?: UseAgentCampaignsOptions): UseAgentCampaignsReturn => ({
    pageTotals: EMPTY_PAGE_TOTALS,
    campaigns: mockCampaigns,
    error: null,
    isLoading: false,
    refresh: vi.fn(),
  }),
);

const HOUR_MS = 60 * 60 * 1000;

const mockNavigation = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
}));

vi.mock('@/features/agents/hooks/agent-campaigns/use-agent-campaigns', () => ({
  useAgentCampaigns: (options?: { limit?: number; page?: number }) =>
    mockUseAgentCampaigns(options),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => mockNavigation.searchParams,
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({ totalLabel, totals }: AutoPaginationProps) => (
    <nav aria-label="pagination">
      {totals?.totalDocs} {totalLabel} / {totals?.totalPages} pages
    </nav>
  ),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/demo${path}` }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@services/core/logger.service', () => ({
  logger: {
    warn: vi.fn(),
  },
}));

vi.mock('@helpers/formatting/cn/cn.util', () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
}));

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

vi.mock('@ui/card/Card', () => ({
  default: ({
    children,
    bodyClassName,
    'data-testid': dataTestId,
  }: {
    children: ReactNode;
    bodyClassName?: string;
    'data-testid'?: string;
  }) => (
    <div data-body-class={bodyClassName} data-testid={dataTestId}>
      {children}
    </div>
  ),
}));

vi.mock('@ui/primitives/badge', () => ({
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

function getRowLabels(section: HTMLElement): string[] {
  return within(section)
    .getAllByTestId('campaign-row')
    .map((row) => row.querySelector('p')?.textContent ?? '');
}

describe('AgentCampaignsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNavigation.searchParams = new URLSearchParams();
    mockUseAgentCampaigns.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      campaigns: mockCampaigns,
      error: null,
      isLoading: false,
      refresh: vi.fn(),
    });
  });

  it('renders the page header and new program link', () => {
    render(<AgentCampaignsPage />);

    expect(screen.getByText('Programs')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /new program/i })).toHaveAttribute(
      'href',
      '/acme/demo/automation/campaigns/new',
    );
  });

  it('reloads the paged and full program lists from the Refresh button', async () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    mockUseAgentCampaigns.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      campaigns: mockCampaigns,
      error: null,
      isLoading: false,
      refresh,
    });
    render(<AgentCampaignsPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    // The paged "All" list and the full list behind the stats share this mock.
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  });

  it('narrows All and Needs you by name from the search field', async () => {
    render(<AgentCampaignsPage />);
    const search = screen.getByRole('textbox', { name: 'Search programs' });

    fireEvent.change(search, { target: { value: 'autumn' } });

    await waitFor(() =>
      expect(getRowLabels(screen.getByTestId('campaign-all'))).toEqual([
        'Autumn Pause',
      ]),
    );
    expect(getRowLabels(screen.getByTestId('campaign-needs-you'))).toEqual([
      'Autumn Pause',
    ]);
    expect(screen.queryByRole('navigation', { name: 'pagination' })).toBeNull();

    fireEvent.change(search, { target: { value: 'nothing-here' } });

    expect(
      await screen.findByText('No programs match your search.'),
    ).toBeVisible();
    expect(screen.queryByTestId('campaign-needs-you')).toBeNull();
  });

  it('renders the KPI stats strip', () => {
    render(<AgentCampaignsPage />);

    const statsStrip = screen.getByTestId('campaign-stats-strip');
    expect(statsStrip).toBeInTheDocument();
    expect(screen.getByText('Total Credits Used')).toBeInTheDocument();
    expect(screen.getByText('Credits Allocated')).toBeInTheDocument();
    expect(screen.getByText('Next Orchestration')).toBeInTheDocument();
  });

  it('lists paused and out-of-credit programs in Needs you, above All', () => {
    render(<AgentCampaignsPage />);

    const needsYou = screen.getByTestId('campaign-needs-you');
    const all = screen.getByTestId('campaign-all');

    expect(
      within(needsYou).getByRole('heading', { name: /needs you/i }),
    ).toBeInTheDocument();
    expect(getRowLabels(needsYou)).toEqual(['Autumn Pause', 'Winter Spend']);
    expect(
      needsYou.compareDocumentPosition(all) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Needs-you rows lead with the resolving action.
    expect(
      within(needsYou).getByRole('link', { name: 'Review Autumn Pause' }),
    ).toHaveAttribute('href', '/acme/demo/automation/campaigns/campaign-3');
  });

  it('hides Needs you when no program needs attention', () => {
    mockUseAgentCampaigns.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      campaigns: mockCampaigns.slice(0, 2),
      error: null,
      isLoading: false,
      refresh: vi.fn(),
    });

    render(<AgentCampaignsPage />);

    expect(screen.queryByTestId('campaign-needs-you')).toBeNull();
    expect(screen.queryByText('Needs you')).toBeNull();
    expect(screen.getByTestId('campaign-all')).toBeInTheDocument();
  });

  it('shows All as a list with no view switch', () => {
    render(<AgentCampaignsPage />);

    const all = screen.getByTestId('campaign-all');
    expect(getRowLabels(all)).toEqual([
      'Spring Launch',
      'Summer Draft',
      'Autumn Pause',
      'Winter Spend',
    ]);
    expect(screen.queryByRole('button', { name: /^(List|Grid)$/ })).toBeNull();
  });

  it('shows one fact line with credits, agents and no empty placeholders', () => {
    render(<AgentCampaignsPage />);

    const all = screen.getByTestId('campaign-all');
    const springRow = within(all)
      .getAllByTestId('campaign-row')
      .find((row) => row.textContent?.includes('Spring Launch'));

    expect(springRow).toBeDefined();
    expect(springRow).toHaveTextContent('320 / 1,000 credits · 2 agents');
    expect(springRow).not.toHaveTextContent('—');
    expect(
      within(springRow as HTMLElement).getByRole('progressbar', {
        name: '32% of credits used',
      }),
    ).toBeInTheDocument();
  });

  it('renders exactly one visible action per row', () => {
    render(<AgentCampaignsPage />);

    for (const row of screen.getAllByTestId('campaign-row')) {
      expect(within(row).getAllByRole('link')).toHaveLength(1);
      expect(within(row).queryAllByRole('button')).toHaveLength(0);
    }
    expect(
      screen.getByRole('link', { name: 'Open Spring Launch' }),
    ).toHaveAttribute('href', '/acme/demo/automation/campaigns/campaign-1');
  });

  it('shows relative run times from the message catalog', () => {
    const now = Date.now();
    mockUseAgentCampaigns.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      campaigns: mockCampaigns.map((campaign) =>
        campaign.id === 'campaign-1'
          ? {
              ...campaign,
              lastOrchestratedAt: new Date(now - 2 * HOUR_MS).toISOString(),
              nextOrchestratedAt: new Date(
                now + 3 * HOUR_MS + 5 * 60_000,
              ).toISOString(),
            }
          : campaign,
      ),
      error: null,
      isLoading: false,
      refresh: vi.fn(),
    });

    render(<AgentCampaignsPage />);

    const springRow = within(screen.getByTestId('campaign-all'))
      .getAllByTestId('campaign-row')
      .find((row) => row.textContent?.includes('Spring Launch'));
    expect(springRow).toHaveTextContent(
      '320 / 1,000 credits · 2 agents · Last run 2h ago',
    );
    expect(
      within(screen.getByTestId('campaign-stats-strip')).getByText('in 3h'),
    ).toBeInTheDocument();
  });

  it('server-pages the All collection from the URL page', () => {
    mockNavigation.searchParams = new URLSearchParams('page=3');

    render(<AgentCampaignsPage />);

    expect(mockUseAgentCampaigns).toHaveBeenCalledWith({
      limit: ITEMS_PER_PAGE,
      page: 3,
    });
    expect(mockUseAgentCampaigns).toHaveBeenCalledWith(undefined);
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toBeVisible();
  });

  it('shows neither the empty state nor the New program action while loading', () => {
    mockUseAgentCampaigns.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      campaigns: [],
      error: null,
      isLoading: true,
      refresh: vi.fn(),
    });

    render(<AgentCampaignsPage />);

    expect(screen.queryByText('No programs yet')).toBeNull();
    expect(screen.queryByRole('link', { name: /New program/ })).toBeNull();
    expect(screen.getByTestId('campaign-all')).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('shows a load error with Retry instead of the empty state', () => {
    const refresh = vi.fn();
    mockUseAgentCampaigns.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      campaigns: [],
      error: new Error('Network down'),
      isLoading: false,
      refresh,
    });

    render(<AgentCampaignsPage />);

    expect(screen.queryByText('No programs yet')).toBeNull();
    expect(screen.queryByTestId('campaign-needs-you')).toBeNull();
    expect(screen.queryByTestId('campaign-stats-strip')).toBeNull();

    const all = screen.getByTestId('campaign-all');
    expect(within(all).getByRole('alert')).toHaveTextContent(
      "Programs couldn't load.",
    );
    expect(
      screen.queryByRole('button', { name: /^(View|label): / }),
    ).toBeNull();

    fireEvent.click(within(all).getByRole('button', { name: 'Retry' }));
    // Retry refetches both the paged list and the full set behind the strip.
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('recovers the collection after a successful retry', () => {
    const refresh = vi.fn<() => Promise<void>>();
    refresh.mockImplementation(() => {
      mockUseAgentCampaigns.mockReturnValue({
        pageTotals: EMPTY_PAGE_TOTALS,
        campaigns: mockCampaigns,
        error: null,
        isLoading: false,
        refresh,
      });
      return Promise.resolve();
    });
    mockUseAgentCampaigns.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      campaigns: [],
      error: new Error('Network down'),
      isLoading: false,
      refresh,
    });

    const { rerender } = render(<AgentCampaignsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    rerender(<AgentCampaignsPage />);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(getRowLabels(screen.getByTestId('campaign-all'))).toEqual([
      'Spring Launch',
      'Summer Draft',
      'Autumn Pause',
      'Winter Spend',
    ]);
    expect(screen.getByTestId('campaign-needs-you')).toBeInTheDocument();
  });

  it('shows empty state when no campaigns', () => {
    mockUseAgentCampaigns.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      campaigns: [],
      error: null,
      isLoading: false,
      refresh: vi.fn(),
    });

    render(<AgentCampaignsPage />);

    expect(screen.getByText('No programs yet')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Create your first multi-agent program to coordinate content production.',
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /new program/i })).toHaveLength(
      1,
    );
    expect(screen.queryByTestId('campaign-all')).toBeNull();
  });

  it('shows a list skeleton while loading', () => {
    mockUseAgentCampaigns.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      campaigns: [],
      error: null,
      isLoading: true,
      refresh: vi.fn(),
    });

    render(<AgentCampaignsPage />);

    const all = screen.getByTestId('campaign-all');
    expect(all).toHaveAttribute('aria-busy', 'true');
    expect(within(all).getByTestId('list-rows-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('campaign-needs-you')).toBeNull();
    expect(screen.queryByText('No programs yet')).toBeNull();
  });
  it('renders totals from the paged collection rather than the full overview', () => {
    mockUseAgentCampaigns.mockImplementation((options) => ({
      campaigns: options?.page ? mockCampaigns.slice(0, 1) : mockCampaigns,
      pageTotals: options?.page
        ? { totalDocs: 61, totalPages: 5 }
        : { totalDocs: 200, totalPages: 1 },
      error: null,
      isLoading: false,
      refresh: vi.fn(),
    }));
    render(<AgentCampaignsPage />);
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveTextContent('61 programs / 5 pages');
  });

  it('counts a single program in the singular', () => {
    mockUseAgentCampaigns.mockReturnValue({
      campaigns: mockCampaigns.slice(0, 1),
      pageTotals: { totalDocs: 1, totalPages: 1 },
      error: null,
      isLoading: false,
      refresh: vi.fn(),
    });
    render(<AgentCampaignsPage />);

    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveTextContent('1 program / 1 pages');
  });
});
