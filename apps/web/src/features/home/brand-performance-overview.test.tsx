// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import {
  AnalyticsMetric,
  AnalyticsMetricAvailability,
  CredentialPlatform,
  Platform,
} from '@genfeedai/contracts';
import type {
  IAccountAnalytics,
  IAccountMetricValue,
  ICredential,
} from '@genfeedai/contracts/interfaces';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TopPostData } from '@/hooks/data/analytics/use-top-posts/use-top-posts';

const mocks = vi.hoisted(() => ({
  findBrandAnalytics: vi.fn(),
  getAccountAnalytics: vi.fn(),
  getOverview: vi.fn(),
  getTimeSeries: vi.fn(),
  getTopContent: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'moonrise', orgSlug: 'acme' }),
  usePathname: () => '/acme/moonrise/workspace/overview',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useLocale: () => 'en',
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('token-1'),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({
    brandId: 'brand_1',
    isReady: true,
    organizationId: 'org_1',
    pageScope: 'brand',
  }),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('@services/analytics/analytics.service', () => ({
  AnalyticsService: { getInstance: () => mocks },
}));

vi.mock('@services/social/brands.service', () => ({
  BrandsService: { getInstance: () => mocks },
}));

vi.mock(
  '@/features/analytics/components/analytics/charts/platform-time-series/platform-time-series-chart',
  () => ({
    PlatformTimeSeriesChart: ({ platforms }: { platforms: string[] }) => (
      <div data-testid="views-chart">{platforms.join(',')}</div>
    ),
  }),
);

const { default: BrandPerformanceOverview } = await import(
  './brand-performance-overview'
);

function metric(
  name: AnalyticsMetric,
  values: Partial<IAccountMetricValue>,
): IAccountMetricValue {
  return {
    availability: AnalyticsMetricAvailability.OBSERVED,
    change: null,
    lifetime: null,
    metric: name,
    ...values,
  };
}

function account(
  id: string,
  platform: Platform,
  metrics: IAccountMetricValue[],
): IAccountAnalytics {
  return {
    coverage: 1,
    evaluation: null,
    freshnessHours: 2,
    identity: {
      brandId: 'brand_1',
      brandLabel: 'Moonrise',
      connectedAt: null,
      credentialId: id,
      externalAvatar: null,
      externalHandle: `@${id}`,
      externalId: id,
      externalName: id,
      firstPublishedAt: null,
      firstTrackedAt: null,
      isConnected: true,
      label: `Account ${id}`,
      manageHref: '',
      platform,
    },
    metrics,
    publishedPosts: 3,
  };
}

function post(overrides: Partial<TopPostData>): TopPostData {
  return {
    engagementRate: 0,
    label: 'Launch day recap',
    metricsStatus: 'collected',
    platform: 'twitter',
    postId: 'post_1',
    totalComments: 4,
    totalEngagement: 0,
    totalLikes: 80,
    totalSaves: 0,
    totalShares: 0,
    totalViews: 18_400,
    ...overrides,
  };
}

const CREDENTIALS = [
  { id: 'x', platform: CredentialPlatform.TWITTER },
  { id: 'x2', platform: CredentialPlatform.TWITTER },
  { id: 'yt', platform: CredentialPlatform.YOUTUBE },
] as ICredential[];

function open(
  props: Partial<Parameters<typeof BrandPerformanceOverview>[0]> = {},
) {
  return render(
    <BrandPerformanceOverview
      brandId="brand_1"
      brandLabel="Moonrise"
      brandSlug="moonrise"
      credentials={CREDENTIALS}
      isCredentialsReady
      organizationId="org_1"
      orgSlug="acme"
      {...props}
    />,
    { wrapper: queryClientWrapper() },
  );
}

const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .slice(1)
    .map((cell) => cell.textContent);

describe('BrandPerformanceOverview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mocks.findBrandAnalytics.mockResolvedValue({});
    mocks.getOverview.mockResolvedValue({
      avgEngagementRate: 3.9,
      eligibleDestinations: 2,
      growth: { engagement: 0, posts: 0, views: 12 },
      totalPosts: 72,
      totalViews: 817_000,
      viewDestinations: 2,
    });
    mocks.getTimeSeries.mockResolvedValue([]);
    mocks.getAccountAnalytics.mockResolvedValue({
      audienceTotal: 54600,
      total: 101,
      accounts: [
        account('x', Platform.TWITTER, [
          metric(AnalyticsMetric.VIEWS, { change: 412_000 }),
          metric(AnalyticsMetric.FOLLOWERS, { lifetime: 20_000 }),
        ]),
        account('yt', Platform.YOUTUBE, [
          metric(AnalyticsMetric.VIEWS, {
            availability: AnalyticsMetricAvailability.UNAVAILABLE,
          }),
          metric(AnalyticsMetric.FOLLOWERS, {}),
          metric(AnalyticsMetric.SUBSCRIBERS, { lifetime: 4_600 }),
        ]),
      ],
    });
    mocks.getTopContent.mockResolvedValue([post({})]);
  });

  it('shows the server audience including accounts beyond the preview', async () => {
    open();

    const totals = await screen.findByRole('region', { name: 'Totals' });
    await waitFor(() => {
      for (const value of ['817K', '3.9%', '55K', '72']) {
        expect(within(totals).getByText(value)).toBeInTheDocument();
      }
    });
    expect(await screen.findByTestId('views-chart')).toHaveTextContent(
      'twitter,youtube',
    );
  });

  it('lists the account preview, with a dash where the network gave no number', async () => {
    open();

    const accounts = within(screen.getByTestId('operational-home-accounts'));
    expect(
      await accounts.findByRole('link', { name: 'See all' }),
    ).toHaveAttribute('href', '/acme/moonrise/analytics/accounts');
    const x = await accounts.findByRole('row', { name: /@x\b/ });
    expect(cells(x)).toEqual(['412K', '20K', '3']);
    expect(cells(accounts.getByRole('row', { name: /@yt/ }))).toEqual([
      '-',
      '4.6K',
      '3',
    ]);
    expect(accounts.getByRole('link', { name: 'Account x' })).toHaveAttribute(
      'href',
      '/acme/moonrise/analytics/accounts/x',
    );
  });

  it('lists published posts, never a zero for one not measured yet', async () => {
    mocks.getTopContent.mockResolvedValue([
      post({}),
      post({
        label: '',
        description: '<p>Fresh &amp; new</p>',
        metricsStatus: 'pending',
        postId: 'post_2',
        totalComments: 0,
        totalLikes: 0,
        totalViews: null,
      }),
    ]);
    open();

    const published = within(screen.getByTestId('operational-home-published'));
    expect(
      cells(await published.findByRole('row', { name: /Launch day recap/ })),
    ).toEqual(['18K', '80', '4']);
    expect(cells(published.getByRole('row', { name: /Fresh & new/ }))).toEqual([
      '-',
      '-',
      '-',
    ]);
    expect(
      published.getByRole('link', { name: 'Launch day recap' }),
    ).toHaveAttribute('href', '/acme/moonrise/publishing/posts/post_1');
    expect(published.getByRole('link', { name: 'See all' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/acme\/moonrise\/publishing\/posts\?.*posted/),
    );
  });

  it('reads every section again for the chosen period', async () => {
    open();
    await waitFor(() => expect(mocks.getTopContent).toHaveBeenCalled());

    await userEvent.click(screen.getByRole('button', { name: /30 days$/ }));
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: '7 days' }),
    );

    const spanOf = (read: typeof mocks.getOverview) => {
      const { endDate, startDate } = read.mock.lastCall?.[0] ?? {};
      return (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1;
    };
    await waitFor(() => {
      for (const read of [
        mocks.getAccountAnalytics,
        mocks.getOverview,
        mocks.getTimeSeries,
        mocks.getTopContent,
      ]) {
        expect(spanOf(read)).toBe(7);
      }
    });
  });

  it('fails one section without hiding the others', async () => {
    mocks.getAccountAnalytics.mockRejectedValue(new Error('down'));
    open();

    expect(
      await screen.findByText('Account results could not be loaded.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('Launch day recap')).toBeInTheDocument();
    expect(await screen.findByText('817K')).toBeInTheDocument();
  });

  it('does not show failed totals as zeros', async () => {
    mocks.getOverview.mockRejectedValue(new Error('down'));
    open();

    const totals = within(screen.getByRole('region', { name: 'Totals' }));
    await waitFor(() =>
      expect(totals.getAllByText('Unavailable')).toHaveLength(3),
    );
    expect(totals.queryByText('0')).not.toBeInTheDocument();
  });

  it('asks for a first account instead of showing empty numbers', () => {
    open({ credentials: [] });

    expect(screen.getByText('No accounts connected')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Connect account' }),
    ).toHaveAttribute(
      'href',
      '/acme/moonrise/workspace/overview?settings=brand%2Faccounts',
    );
    expect(mocks.getAccountAnalytics).not.toHaveBeenCalled();
  });

  it('does not call the brand empty before its accounts are known', () => {
    open({ credentials: [], isCredentialsReady: false });

    expect(screen.queryByText('No accounts connected')).toBeNull();
    expect(
      screen.getByTestId('operational-home-performance'),
    ).toBeInTheDocument();
  });
});
