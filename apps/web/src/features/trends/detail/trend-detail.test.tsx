import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import '@testing-library/jest-dom/vitest';
import type { TrendDetailData } from '@props/trends/trends-page.props';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TrendDetail from '@/features/trends/detail/trend-detail';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const pushMock = vi.fn();
const backMock = vi.fn();
const getTrendByIdMock = vi.fn();

const trendDetailFixture = {
  analysis: {
    recommendation: 'Post within the next 24 hours.',
    summary: 'Rising interest in agent tooling.',
  },
  relatedTrends: [],
  trend: {
    growthRate: 25,
    id: 'trend-1',
    mentions: 12500,
    metadata: {
      engagementRate: 3.75,
      hashtags: ['aiagents', '#tooling'],
      impressions: 98000,
      reach: 45000,
      sampleContent: 'Everyone is shipping agents this week.',
    },
    platform: 'twitter',
    topic: 'AI agents',
    viralityScore: 88,
  },
} as unknown as TrendDetailData;

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));

vi.mock('@contexts/ui/context-sidebar-context', () => ({
  useContextSidebar: () => null,
  ContextSidebarPanel: ({
    children,
    selection,
  }: {
    children: ReactNode;
    selection: { kind: string; title: string } | null;
  }) =>
    selection ? (
      <aside data-kind={selection.kind} data-testid="context-sidebar">
        <h2>{selection.title}</h2>
        {children}
      </aside>
    ) : null,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ back: backMock, push: pushMock }),
}));

// Identity-stable: both are dependencies of the fetch effect.
const getTrendsServiceMock = async () => ({
  getTrendById: getTrendByIdMock,
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getTrendsServiceMock,
}));

// `vi.hoisted` so the singleton exists before `error-handler.util`'s static
// initializer pulls `NotificationsService.getInstance()` at import time.
const notificationsServiceMock = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => notificationsServiceMock,
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

describe('TrendDetail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getTrendByIdMock.mockResolvedValue(trendDetailFixture);
  });

  it('renders the trend metrics once loaded', async () => {
    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    // The shell chrome ('Trend Metrics', 'Mentions') renders before the
    // request resolves, so wait on the loaded value rather than the labels.
    expect(await screen.findByText('88/100')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'AI agents' })).toHaveLength(
      1,
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'AI agents' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Trend Metrics')).toBeInTheDocument();
    expect(screen.getByText('Mentions')).toBeInTheDocument();
    expect(screen.getByText('Virality Score')).toBeInTheDocument();
  });

  it('shows the views of a YouTube trend and none of its stored scores', async () => {
    getTrendByIdMock.mockResolvedValue({
      ...trendDetailFixture,
      trend: { ...trendDetailFixture.trend, platform: 'youtube' },
    });
    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    expect(await screen.findByText('12.5k')).toBeInTheDocument();
    for (const score of ['88/100', '+25%', '3.8%'])
      expect(screen.queryByText(score)).not.toBeInTheDocument();
  });

  it('prefixes a positive growth rate', async () => {
    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(screen.getByText('+25%')).toBeInTheDocument();
    });
  });

  it('renders a dash for metadata the trend does not carry', async () => {
    getTrendByIdMock.mockResolvedValue({
      ...trendDetailFixture,
      trend: { ...trendDetailFixture.trend, metadata: undefined },
    });

    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(screen.getAllByText('-').length).toBeGreaterThanOrEqual(3);
    });
  });

  it('normalises hashtags to a single leading hash', async () => {
    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(screen.getByText('#aiagents')).toBeInTheDocument();
    });
    expect(screen.getByText('#tooling')).toBeInTheDocument();
  });

  it('renders the sample content when present', async () => {
    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(
        screen.getByText('Everyone is shipping agents this week.'),
      ).toBeInTheDocument();
    });
  });

  it('links a related trend to its page and summarises it in the sidebar from the row', async () => {
    getTrendByIdMock.mockResolvedValue({
      ...trendDetailFixture,
      relatedTrends: [
        {
          growthRate: 4,
          id: 'trend-2',
          metadata: {
            growthMeasured: true,
            sampleContent: 'Cross platform sample',
          },
          mentions: 800,
          platform: 'tiktok',
          topic: 'Agent tooling',
          viralityScore: 61,
        },
      ],
    });

    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    const link = await screen.findByRole('link', {
      name: 'Open Agent tooling',
    });
    expect(link).toHaveAttribute(
      'href',
      '/acme/moonrise/discovery/trends/trend-2',
    );
    fireEvent.click(link);
    expect(screen.queryByTestId('context-sidebar')).not.toBeInTheDocument();

    fireEvent.click(within(link.closest('tr') as HTMLElement).getByText('800'));

    const sidebar = await screen.findByTestId('context-sidebar');
    expect(sidebar).toHaveAttribute('data-kind', 'trend');
    expect(within(sidebar).getByText('Cross platform sample')).toBeVisible();
    expect(
      within(sidebar).getByRole('link', { name: 'Open Agent tooling' }),
    ).toHaveAttribute('href', '/acme/moonrise/discovery/trends/trend-2');
  });

  it('shows the shell chrome before the request resolves', () => {
    getTrendByIdMock.mockReturnValue(new Promise(() => undefined));

    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    expect(screen.getByText('Loading trend…')).toBeInTheDocument();
    expect(screen.getByText('Trend Metrics')).toBeInTheDocument();
    expect(screen.getByText('Mentions')).toBeInTheDocument();
    // The dedicated body-skeleton wrapper was dropped in #4150's shell-first
    // loading pass — MetricCard now renders its own pulse placeholder per
    // KPI tile while the request is in flight.
    const metricCards = screen.getAllByTestId('metric-card');
    expect(metricCards.length).toBeGreaterThan(0);
    expect(
      metricCards[0].querySelector('[data-slot="skeleton"]'),
    ).toBeInTheDocument();
  });

  it('surfaces a failure and notifies the user', async () => {
    getTrendByIdMock.mockRejectedValue(new Error('nope'));

    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Could not load this trend.' }),
      ).toBeVisible();
    });
    expect(notificationsServiceMock.error).toHaveBeenCalledWith(
      'Could not load this trend.',
    );
  });

  it('loads the trend again from the error state', async () => {
    getTrendByIdMock.mockRejectedValueOnce(new Error('nope'));
    const user = userEvent.setup();

    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => {
      expect(
        screen.queryByText('Could not load this trend.'),
      ).not.toBeInTheDocument();
    });
    expect(
      await screen.findByRole('button', { name: /remix in agent/i }),
    ).toBeVisible();
  });

  it('navigates back from the error state', async () => {
    getTrendByIdMock.mockRejectedValue(new Error('nope'));
    const user = userEvent.setup();

    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /go back/i })).toBeVisible();
    });

    await user.click(screen.getByRole('button', { name: /go back/i }));

    expect(backMock).toHaveBeenCalledTimes(1);
  });

  it('routes the remix action into the agent', async () => {
    const user = userEvent.setup();
    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /remix in agent/i }),
      ).toBeVisible();
    });
    expect(
      within(screen.getByTestId('container-header-actions')).getByRole(
        'button',
        { name: /remix in agent/i },
      ),
    ).toBeVisible();

    await user.click(screen.getByRole('button', { name: /remix in agent/i }));

    expect(pushMock).toHaveBeenCalledTimes(1);
    expect(String(pushMock.mock.calls[0]?.[0])).toContain('/agent');
  });

  it('paints a trend it already loaded straight away when you come back', async () => {
    const client = createTestQueryClient();
    const firstVisit = render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(client),
    });
    expect(await screen.findByText('88/100')).toBeInTheDocument();
    firstVisit.unmount();

    getTrendByIdMock.mockReturnValue(new Promise(() => undefined));
    render(<TrendDetail trendId="trend-1" />, {
      wrapper: queryClientWrapper(client),
    });

    expect(screen.getByText('88/100')).toBeInTheDocument();
    expect(screen.queryByText('Loading trend…')).not.toBeInTheDocument();
  });
});
