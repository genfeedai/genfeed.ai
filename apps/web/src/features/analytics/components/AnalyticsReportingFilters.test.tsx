import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import AnalyticsReportingFilters from './AnalyticsReportingFilters';

vi.mock('next-intl', async () => ({
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
}));

const state = vi.hoisted(() => ({
  accounts: [] as Array<{
    identity: { credentialId: string; label: string; platform: string };
  }>,
  setFilter: vi.fn(),
  options: undefined as unknown,
  facets: [] as Array<{ key: string; onChange: (value: string) => void }>,
  filters: { credentialId: 'unavailable-account', platform: 'instagram' } as {
    credentialId?: string;
    platform?: string;
  },
}));
vi.mock('@contexts/analytics/analytics-context', () => ({
  useAnalyticsContext: () => ({
    dateRange: {
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-01-07'),
    },
    filters: state.filters,
    setFilter: state.setFilter,
  }),
}));
vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: (options: unknown) => {
    state.options = options;
    return { data: { accounts: state.accounts }, isError: false };
  },
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/org/brand${path}` }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ organizationId: 'org', brandId: 'brand' }),
}));
vi.mock('@ui/navigation/filter-menu/FilterMenu', () => ({
  default: ({
    onClear,
    facets,
  }: {
    onClear: () => void;
    facets: typeof state.facets;
  }) => {
    state.facets = facets;
    return (
      <button type="button" onClick={onClear}>
        Clear reporting filters
      </button>
    );
  },
}));
beforeEach(() => {
  state.setFilter.mockClear();
  state.accounts = [];
});
it('retains the invalid account as an explicit narrow selection and labels date and network', async () => {
  render(<AnalyticsReportingFilters />);
  expect(screen.getByText(/2026-01-01 – 2026-01-07/)).toHaveTextContent(
    'UTC · instagram · Selected account unavailable',
  );
  const service = {
    getAccountAnalytics: vi.fn().mockResolvedValue({ accounts: [] }),
  };
  await (
    state.options as { queryFn: (service: unknown) => Promise<unknown> }
  ).queryFn(service);
  expect(service.getAccountAnalytics).toHaveBeenCalledWith(
    expect.objectContaining({
      organizationId: 'org',
      brandId: 'brand',
      startDate: '2026-01-01',
      endDate: '2026-01-07',
    }),
  );
  expect(state.setFilter).not.toHaveBeenCalled();
  expect(screen.queryByRole('link', { name: 'Posts' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Overview' })).toBeNull();
});
it('clears only network and account so dates and other filters survive', () => {
  render(<AnalyticsReportingFilters />);
  screen.getByRole('button', { name: 'Clear reporting filters' }).click();
  expect(state.setFilter.mock.calls).toEqual([
    ['platform', undefined],
    ['credentialId', undefined],
  ]);
});

it('opens the selected account detail with dates and network while preserving evaluation access', () => {
  state.accounts = [
    {
      identity: {
        credentialId: 'unavailable-account',
        label: 'Account one',
        platform: 'instagram',
      },
    },
  ];
  render(<AnalyticsReportingFilters />);
  expect(
    screen.getByRole('link', { name: 'Account details and evaluation' }),
  ).toHaveAttribute(
    'href',
    '/org/brand/analytics/accounts/unavailable-account?startDate=2026-01-01&endDate=2026-01-07&platform=instagram&credentialId=unavailable-account',
  );
});

it('clears an incompatible account when switching networks', () => {
  render(<AnalyticsReportingFilters />);
  state.facets.find((facet) => facet.key === 'platform')?.onChange('twitter');
  expect(state.setFilter.mock.calls).toEqual([
    ['platform', 'twitter'],
    ['credentialId', undefined],
  ]);
});
it('aligns the network when selecting an account from another network', () => {
  state.accounts = [
    {
      identity: { credentialId: 'other', label: 'Other', platform: 'twitter' },
    },
  ];
  render(<AnalyticsReportingFilters />);
  state.facets.find((facet) => facet.key === 'credentialId')?.onChange('other');
  expect(state.setFilter.mock.calls).toEqual([
    ['credentialId', 'other'],
    ['platform', 'twitter'],
  ]);
});

it('reads every allowed account page and names options without exposing IDs', async () => {
  render(<AnalyticsReportingFilters />);
  const account = {
    identity: {
      credentialId: 'unavailable-account',
      platform: 'instagram',
      label: 'Late account',
    },
  };
  const service = {
    getAccountAnalytics: async ({
      page,
      brandId,
      organizationId,
    }: {
      page: number;
      brandId: string;
      organizationId: string;
    }) => {
      if (brandId !== 'brand' || organizationId !== 'org')
        throw new Error('Unscoped account request');
      return { accounts: page === 2 ? [account] : [], totalPages: 2 };
    },
  };
  const data = await (
    state.options as {
      queryFn: (
        service: unknown,
      ) => Promise<{ accounts: typeof state.accounts }>;
    }
  ).queryFn(service);
  expect(data.accounts).toEqual([account]);
  state.accounts = [
    {
      identity: {
        credentialId: 'private-id',
        label: '',
        platform: 'instagram',
      },
    },
  ];
  render(<AnalyticsReportingFilters />);
  const accountFacet = state.facets.find((item) => item.key === 'credentialId');
  expect(accountFacet).toMatchObject({
    options: expect.arrayContaining([
      expect.objectContaining({ value: 'private-id', label: 'Instagram' }),
    ]),
  });
});
