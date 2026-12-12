import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import AnalyticsReportingFilters from './AnalyticsReportingFilters';

const state = vi.hoisted(() => ({
  setFilter: vi.fn(),
  options: undefined as unknown,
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
    return { data: { accounts: [] }, isError: false };
  },
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/org/brand${path}` }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ organizationId: 'org', brandId: 'brand' }),
}));
vi.mock('@ui/navigation/filter-menu/FilterMenu', () => ({
  default: ({ onClear }: { onClear: () => void }) => (
    <button type="button" onClick={onClear}>
      Clear reporting filters
    </button>
  ),
}));
beforeEach(() => {
  state.setFilter.mockClear();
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
  expect(screen.getByRole('link', { name: 'Posts' })).toHaveAttribute(
    'href',
    '/org/brand/analytics/posts?startDate=2026-01-01&endDate=2026-01-07&platform=instagram&credentialId=unavailable-account',
  );
});
it('clears only network and account so dates and other filters survive', () => {
  render(<AnalyticsReportingFilters />);
  screen.getByRole('button', { name: 'Clear reporting filters' }).click();
  expect(state.setFilter.mock.calls).toEqual([
    ['platform', undefined],
    ['credentialId', undefined],
  ]);
});
