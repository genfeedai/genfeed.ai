import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { render, screen, waitFor } from '@testing-library/react';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AnalyticsOverviewPerformanceDataset from './analytics-overview-performance-dataset';

const requestState = vi.hoisted(() => ({
  summary: null as Record<string, unknown> | null,
}));
const mocks = vi.hoisted(() => ({
  getWeeklySummary: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  const translate = translateFromCatalog('pages.analytics.performanceDataset');
  return { useTranslations: () => translate };
});

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@contexts/analytics/analytics-context', () => ({
  useAnalyticsContext: () => ({
    dateRange: {
      endDate: new Date('2026-10-18T00:00:00.000Z'),
      startDate: new Date('2026-10-12T00:00:00.000Z'),
    },
  }),
}));

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => (pageId: string) =>
    `?settings=${encodeURIComponent(pageId)}`,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: 'brand',
    orgHref: (path: string) => `/acme/~${path}`,
    activeHref: (path: string) => `/acme/brand${path}`,
    href: (path: string) => `/acme/brand${path}`,
  }),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  useCollectionScope: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'brand',
  }),
}));

const getService = async () => ({
  getWeeklySummary: mocks.getWeeklySummary.mockImplementation(() =>
    Promise.resolve(requestState.summary),
  ),
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getService,
}));

vi.mock('@services/analytics/content-performance.service', () => ({
  ContentPerformanceService: class ContentPerformanceService {},
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@ui/primitives/badge', () => ({
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

function buildSummary(overrides: Record<string, unknown> = {}) {
  return {
    avgEngagementByContentType: [],
    avgEngagementByPlatform: [],
    bestPostingTimes: [],
    dataset: {
      confidence: 'low',
      genfeedPosts: 2,
      importedPosts: 3,
      totalPosts: 5,
    },
    topHooks: [],
    topPerformers: [],
    weekOverWeekTrend: {
      currentEngagement: 0,
      direction: 'stable',
      percentageChange: 0,
      previousEngagement: 0,
    },
    worstPerformers: [],
    ...overrides,
  };
}

describe('AnalyticsOverviewPerformanceDataset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requestState.summary = null;
  });

  it('shows its title over a skeleton while loading, then nothing when there is no summary', async () => {
    requestState.summary = null;
    const { container } = render(<AnalyticsOverviewPerformanceDataset />, {
      wrapper: queryClientWrapper(),
    });
    expect(
      screen.getByRole('heading', { name: 'Performance dataset' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Performance dataset');
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('renders nothing instead of crashing when the summary has no dataset', async () => {
    // A generic/unhandled API-error fallback can resolve as an empty object
    // instead of rejecting -- this must degrade to the same "nothing yet"
    // state as no summary, not throw reading `dataset.confidence`. #5381.
    requestState.summary = { topPerformers: [] };
    const { container } = render(<AnalyticsOverviewPerformanceDataset />, {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => expect(mocks.getWeeklySummary).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the dataset line and confidence badge', async () => {
    requestState.summary = buildSummary();
    render(<AnalyticsOverviewPerformanceDataset />, {
      wrapper: queryClientWrapper(),
    });

    expect(await screen.findByText('5 posts · 3 imported')).toBeInTheDocument();
    expect(screen.getByText('Low confidence')).toBeInTheDocument();
  });

  it('requests the summary for the selected analytics date range', async () => {
    requestState.summary = buildSummary();
    render(<AnalyticsOverviewPerformanceDataset />, {
      wrapper: queryClientWrapper(),
    });

    await screen.findByText('Low confidence');
    expect(mocks.getWeeklySummary).toHaveBeenCalledWith({
      brandId: 'brand-1',
      endDate: '2026-10-18',
      startDate: '2026-10-12',
    });
  });

  it('shows the connect-accounts link for low confidence', async () => {
    requestState.summary = buildSummary({
      dataset: {
        confidence: 'none',
        genfeedPosts: 0,
        importedPosts: 0,
        totalPosts: 0,
      },
    });
    render(<AnalyticsOverviewPerformanceDataset />, {
      wrapper: queryClientWrapper(),
    });

    const link = await screen.findByRole('link', {
      name: 'Connect more accounts',
    });
    expect(link).toHaveAttribute('href', '?settings=brand%2Faccounts');
  });

  it('does not show the connect-accounts link for high confidence', async () => {
    requestState.summary = buildSummary({
      dataset: {
        confidence: 'high',
        genfeedPosts: 30,
        importedPosts: 10,
        totalPosts: 40,
      },
    });
    render(<AnalyticsOverviewPerformanceDataset />, {
      wrapper: queryClientWrapper(),
    });

    await screen.findByText('High confidence');
    expect(
      screen.queryByRole('link', { name: 'Connect more accounts' }),
    ).toBeNull();
  });

  it('marks imported top performers without linking to a Genfeed post', async () => {
    requestState.summary = buildSummary({
      topPerformers: [
        {
          comments: 0,
          description: 'An imported post',
          engagementRate: 4.2,
          id: 'source-1',
          likes: 0,
          origin: 'imported',
          platform: 'instagram',
          postId: 'source-1',
          saves: 0,
          shares: 0,
          sourcePostId: 'source-1',
          title: 'Imported win',
          views: 100,
        },
        {
          comments: 0,
          description: 'A genfeed post',
          engagementRate: 3.1,
          id: 'analytics-1',
          likes: 0,
          origin: 'genfeed',
          platform: 'tiktok',
          postId: 'post-1',
          saves: 0,
          shares: 0,
          title: 'Genfeed win',
          views: 80,
        },
      ],
    });
    render(<AnalyticsOverviewPerformanceDataset />, {
      wrapper: queryClientWrapper(),
    });

    await screen.findByText('Genfeed win');
    expect(screen.getByText('Imported win')).toBeInTheDocument();
    expect(screen.getByText('Imported')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Imported win/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Genfeed win' })).toHaveAttribute(
      'href',
      '/acme/brand/publishing/posts/post-1',
    );
  });

  it('paints the dataset line it already loaded straight away when you come back', async () => {
    requestState.summary = buildSummary();
    const client = createTestQueryClient();
    const firstVisit = render(<AnalyticsOverviewPerformanceDataset />, {
      wrapper: queryClientWrapper(client),
    });
    expect(await screen.findByText('5 posts · 3 imported')).toBeInTheDocument();
    firstVisit.unmount();

    mocks.getWeeklySummary.mockImplementation(() => new Promise(() => {}));
    render(<AnalyticsOverviewPerformanceDataset />, {
      wrapper: queryClientWrapper(client),
    });

    expect(screen.getByText('5 posts · 3 imported')).toBeInTheDocument();
  });
});
