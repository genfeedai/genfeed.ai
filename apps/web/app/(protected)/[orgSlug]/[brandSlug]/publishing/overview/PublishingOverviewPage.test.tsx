// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { TargetExecutionState, TurboRunItemStatus } from '@genfeedai/contracts';
import { OrganizationsService } from '@services/organization/organizations.service';
import { BrandsService } from '@services/social/brands.service';
import { render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
interface MockQueryResult {
  data?: unknown;
  error?: Error | null;
  isError?: boolean;
  isLoading: boolean;
  refetch?: ReturnType<typeof vi.fn>;
}

interface MockQueryOptions {
  enabled?: boolean;
  queryKey: readonly unknown[];
}

const mocks = vi.hoisted(() => ({
  brandId: 'brand-1' as string | undefined,
  pageScope: 'brand' as 'brand' | 'org',
  queryOptions: [] as MockQueryOptions[],
  queryResults: {} as Record<string, MockQueryResult | undefined>,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: mocks.brandId }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('token'),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/acme/main${path}`,
  }),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isBrandResourceReady: ({
    brandId,
    isReady,
    organizationId,
  }: {
    brandId?: string;
    isReady: boolean;
    organizationId: string;
  }) => Boolean(brandId && isReady && organizationId),
  isCollectionFetchReady: ({
    brandId,
    isReady,
    organizationId,
    pageScope,
  }: {
    brandId?: string;
    isReady: boolean;
    organizationId: string;
    pageScope: 'brand' | 'org';
  }) =>
    Boolean(
      isReady && organizationId && (pageScope === 'org' || Boolean(brandId)),
    ),
  toBrandListParams: ({ brandId }: { brandId?: string }) =>
    brandId ? { brandId } : {},
  useCollectionScope: () => ({
    brandId: mocks.brandId,
    isReady: true,
    organizationId: 'org-1',
    pageScope: mocks.pageScope,
  }),
}));

vi.mock('@services/turbo/turbo-runs.service', () => ({
  TurboRunsService: { getInstance: vi.fn() },
}));

vi.mock('@services/social/brands.service', () => ({
  BrandsService: { getInstance: vi.fn() },
}));

vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: { getInstance: vi.fn() },
}));

vi.mock('@services/organization/credentials.service', () => ({
  CredentialsService: { getInstance: vi.fn() },
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: MockQueryOptions) => {
    mocks.queryOptions.push(options);
    return {
      data: undefined,
      error: null,
      isError: false,
      isLoading: false,
      refetch: vi.fn(),
      ...mocks.queryResults[String(options.queryKey[0])],
    };
  },
}));

vi.mock('@ui/card/Card', () => ({
  default: ({ children }: { children: ReactNode }) => (
    <section>{children}</section>
  ),
}));

vi.mock('@ui/kpi/kpi-section/KPISection', () => ({
  default: ({
    error,
    isLoading,
    items,
  }: {
    error?: string | null;
    isLoading?: boolean;
    items: Array<{ isLoading?: boolean; label: string; value: ReactNode }>;
  }) => (
    <section
      aria-label="Publishing metrics"
      data-error={error ?? ''}
      data-loading={String(Boolean(isLoading))}
    >
      {items.map((item) => (
        <div data-loading={String(Boolean(item.isLoading))} key={item.label}>
          <span>{item.label}</span>
          <strong>{item.value}</strong>
        </div>
      ))}
    </section>
  ),
}));

vi.mock('@/components/overview/OverviewLayout', () => ({
  OverviewContent: ({ header }: { header: ReactNode }) => <main>{header}</main>,
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('./components/Next24hQueueSection', () => ({
  default: ({ state }: { state: { data?: unknown[]; status: string } }) => (
    <div data-testid="next-24h-queue">
      {state.status === 'success' ? state.data?.length : state.status}
    </div>
  ),
}));

vi.mock('./components/BlockedTargetsSection', () => ({
  default: ({ state }: { state: { data?: unknown[]; status: string } }) => (
    <div data-testid="blocked-targets">
      {state.status === 'success' ? state.data?.length : state.status}
    </div>
  ),
}));

vi.mock('./components/CadenceGapsSection', () => ({
  default: ({ state }: { state: { data?: unknown[]; status: string } }) => (
    <div data-testid="cadence-gaps">
      {state.status === 'success' ? state.data?.length : state.status}
    </div>
  ),
}));

vi.mock('./components/AccountHealthSection', () => ({
  default: ({ state }: { state: { data?: unknown[]; status: string } }) => (
    <div data-testid="account-health">
      {state.status === 'success' ? state.data?.length : state.status}
    </div>
  ),
}));

import PublishingOverviewPage from './PublishingOverviewPage';

function expectMetric(label: string, value: number): void {
  const metrics = screen.getByRole('region', { name: 'Publishing metrics' });
  const metric = within(metrics).getByText(label).closest('div');
  expect(metric).toHaveTextContent(`${label}${value}`);
}

describe('PublishingOverviewPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brandId = 'brand-1';
    mocks.pageScope = 'brand';
    mocks.queryOptions = [];
    mocks.queryResults = {
      'publish-overview-account-health': { data: [], isLoading: false },
      'publish-overview-batches': { data: [], isLoading: false },
      'publish-overview-failed': { data: [], isLoading: false },
      'publish-overview-not-posted-total': { data: 0, isLoading: false },
      'publish-overview-posted-recent': { data: [], isLoading: false },
      'publish-overview-published-total': { data: 0, isLoading: false },
      'publish-overview-upcoming': { data: [], isLoading: false },
    };
  });

  it('keeps every KPI loading while any overview source is loading', () => {
    mocks.queryResults['publish-overview-batches'] = {
      data: [],
      isLoading: true,
    };

    render(<PublishingOverviewPage />);

    const metrics = screen.getByRole('region', { name: 'Publishing metrics' });
    expect(metrics).toHaveAttribute('data-loading', 'true');
    for (const metric of Array.from(metrics.children)) {
      expect(metric).toHaveAttribute('data-loading', 'true');
    }
  });

  it('shows failures instead of presenting unavailable totals as zero', () => {
    mocks.queryResults = {
      'publish-overview-batches': {
        isError: true,
        isLoading: false,
      },
      'publish-overview-not-posted-total': {
        isError: true,
        isLoading: false,
      },
      'publish-overview-published-total': {
        isError: true,
        isLoading: false,
      },
    };

    render(<PublishingOverviewPage />);

    expect(
      screen.getByRole('region', { name: 'Publishing metrics' }),
    ).toHaveAttribute('data-error', 'Publishing metrics could not be loaded.');
  });

  it('keeps overview section failures independent and lets cadence errors win', () => {
    mocks.queryResults['publish-overview-failed'] = {
      isError: true,
      isLoading: false,
    };
    mocks.queryResults['publish-overview-account-health'] = {
      isError: true,
      isLoading: false,
    };
    mocks.queryResults['publish-overview-posted-recent'] = {
      data: [],
      isLoading: true,
    };

    render(<PublishingOverviewPage />);

    expect(screen.getByTestId('next-24h-queue')).toHaveTextContent('0');
    expect(screen.getByTestId('blocked-targets')).toHaveTextContent('error');
    expect(screen.getByTestId('account-health')).toHaveTextContent('error');
    expect(screen.getByTestId('cadence-gaps')).toHaveTextContent('error');
  });

  it('aggregates mixed batch statuses without counting reviewed items as ready', () => {
    mocks.queryResults = {
      'publish-overview-batches': {
        data: [
          {
            id: 'batch-1',
            items: [
              { id: 'ready-1', status: TurboRunItemStatus.COMPLETED },
              {
                id: 'approved-1',
                reviewDecision: 'approved',
                status: TurboRunItemStatus.COMPLETED,
              },
              { id: 'failed-1', status: TurboRunItemStatus.FAILED },
              { id: 'pending-1', status: TurboRunItemStatus.PENDING },
            ],
          },
          {
            id: 'batch-2',
            items: [
              { id: 'ready-2', status: TurboRunItemStatus.COMPLETED },
              { id: 'processing-1', status: TurboRunItemStatus.PROCESSING },
            ],
          },
        ],
        isLoading: false,
      },
      'publish-overview-not-posted-total': { data: 3, isLoading: false },
      'publish-overview-published-total': { data: 12, isLoading: false },
    };

    render(<PublishingOverviewPage />);

    expectMetric('Ready to review', 2);
    expectMetric('Not posted', 3);
    expectMetric('Published', 12);
    expectMetric('Failed items', 1);
  });

  it('shows live posts newest first across the organization and excludes inbox deliveries', () => {
    mocks.brandId = undefined;
    mocks.pageScope = 'org';
    const target = {
      executionState: TargetExecutionState.PUBLISHED,
      platform: 'instagram',
      publishedAt: '2026-12-10T12:00:00Z',
    };
    mocks.queryResults['publish-overview-posted-recent'] = {
      isLoading: false,
      data: [
        {
          id: 'older',
          title: 'Older post',
          targets: [{ ...target, id: 'first' }],
        },
        {
          id: 'receipt',
          title: 'Inbox only',
          targets: [{ ...target, id: 'receipt', isProviderDraft: true }],
        },
        {
          id: 'newer',
          title: 'Newer post',
          targets: [
            { ...target, id: 'last', publishedAt: '2026-12-11T12:00:00Z' },
          ],
        },
      ],
    };
    render(<PublishingOverviewPage />);
    const recent = within(screen.getByTestId('publishing-overview-recent'));
    const links = recent.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveTextContent('Newer post');
    expect(links[1]).toHaveTextContent('Older post');
    expect(recent.queryByText('Inbox only')).toBeNull();
  });

  it('loads organization-wide publishing data without a selected brand', () => {
    mocks.brandId = undefined;
    mocks.pageScope = 'org';

    render(<PublishingOverviewPage />);

    const organizationQueryKeys = [
      'publish-overview-batches',
      'publish-overview-not-posted-total',
      'publish-overview-published-total',
      'publish-overview-upcoming',
      'publish-overview-failed',
      'publish-overview-posted-recent',
    ];

    for (const key of organizationQueryKeys) {
      const query = mocks.queryOptions.find(
        ({ queryKey }) => queryKey[0] === key,
      );
      expect(query).toMatchObject({ enabled: true });
    }

    expect(
      mocks.queryOptions.find(
        ({ queryKey }) => queryKey[0] === 'publish-overview-account-health',
      ),
    ).toMatchObject({ enabled: false });
    expect(screen.queryByTestId('account-health')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cadence-gaps')).not.toBeInTheDocument();
  });

  it('passes the derived next-24h queue, blocked groups, cadence gaps, and health rows to their sections', () => {
    mocks.queryResults['publish-overview-upcoming'] = {
      data: [
        {
          id: 'release-1',
          targets: [
            {
              credentialId: 'credential-1',
              executionState: 'scheduled',
              id: 'target-1',
              platform: 'instagram',
              scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            },
          ],
          title: 'Launch post',
        },
      ],
      isLoading: false,
    };
    mocks.queryResults['publish-overview-failed'] = {
      data: [
        {
          id: 'release-2',
          targets: [
            {
              credentialId: 'credential-2',
              error: { code: 'RATE_LIMITED', message: 'Too many requests' },
              executionState: 'failed',
              id: 'target-2',
              platform: 'x',
            },
          ],
          title: 'Failed post',
        },
      ],
      isLoading: false,
    };
    mocks.queryResults['publish-overview-account-health'] = {
      data: [
        {
          credentialId: 'credential-3',
          label: 'Brand Instagram',
          platform: 'instagram',
          riskLevel: 'low',
          score: 90,
          signals: {
            connectedDays: 12,
            profileSignals: 2,
            publishedPosts: 4,
            recentFailures: 0,
          },
          state: 'healthy',
        },
      ],
      isLoading: false,
    };

    render(<PublishingOverviewPage />);

    expect(screen.getByTestId('next-24h-queue')).toHaveTextContent('1');
    expect(screen.getByTestId('blocked-targets')).toHaveTextContent('1');
    expect(screen.getByTestId('cadence-gaps')).toHaveTextContent('1');
    expect(screen.getByTestId('account-health')).toHaveTextContent('1');
  });
  describe('publication totals', () => {
    function readTotalQuery(key: string) {
      const query = mocks.queryOptions.find(
        ({ queryKey }) => queryKey[0] === key,
      ) as
        | (MockQueryOptions & {
            queryFn: () => Promise<number>;
          })
        | undefined;
      if (!query) throw new Error(`No query ${key}`);
      return query;
    }

    it('counts not-posted and posted from the Posts list endpoint, so drafts without a destination account are included', async () => {
      const findBrandPostsPage = vi
        .fn()
        .mockImplementation(async (_brandId, query) => ({
          total: query.publicationState === 'not-posted' ? 3 : 7,
        }));
      vi.mocked(BrandsService.getInstance).mockReturnValue({
        findBrandPostsPage,
      } as never);

      render(<PublishingOverviewPage />);

      await expect(
        readTotalQuery('publish-overview-not-posted-total').queryFn(),
      ).resolves.toBe(3);
      await expect(
        readTotalQuery('publish-overview-published-total').queryFn(),
      ).resolves.toBe(7);
      expect(findBrandPostsPage).toHaveBeenCalledWith('brand-1', {
        limit: 1,
        page: 1,
        publicationState: 'not-posted',
      });
      expect(findBrandPostsPage).toHaveBeenCalledWith('brand-1', {
        limit: 1,
        page: 1,
        publicationState: 'posted',
      });
    });

    it('counts organization-wide when no brand is selected', async () => {
      mocks.brandId = undefined;
      mocks.pageScope = 'org';
      const findOrganizationPostsPage = vi.fn().mockResolvedValue({ total: 5 });
      vi.mocked(OrganizationsService.getInstance).mockReturnValue({
        findOrganizationPostsPage,
      } as never);

      render(<PublishingOverviewPage />);

      await expect(
        readTotalQuery('publish-overview-not-posted-total').queryFn(),
      ).resolves.toBe(5);
      expect(findOrganizationPostsPage).toHaveBeenCalledWith('org-1', {
        limit: 1,
        page: 1,
        publicationState: 'not-posted',
      });
    });
  });
});
