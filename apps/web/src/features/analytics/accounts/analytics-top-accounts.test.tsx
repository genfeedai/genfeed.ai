import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { AnalyticsMetric } from '@genfeedai/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { render as renderView, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AnalyticsTopAccounts from './analytics-top-accounts';

vi.mock('@contexts/analytics/analytics-context', () => ({
  useAnalyticsContext: () => ({
    dateRange: {
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-01-07'),
    },
    filters: {},
    refreshTrigger: 0,
  }),
}));

const mocks = vi.hoisted(() => ({
  pathname: '/acme/brand-x/analytics/overview',
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
    selectedBrand: { slug: 'stale-brand', organization: { slug: 'acme' } },
  }),
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({}),
  usePathname: () => mocks.pathname,
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    getTopAccounts: async () => ({
      accounts: [
        {
          identity: { credentialId: 'account-1', label: 'Account one' },
          metrics: [
            {
              metric: AnalyticsMetric.VIEWS,
              availability: 'observed',
              change: 42,
            },
          ],
        },
      ],
    }),
  }),
}));

let queryClient: QueryClient;

beforeEach(() => {
  queryClient = createTestQueryClient();
});

/** Every render in a test shares one cache, as the app's provider does. */
function render(ui: ReactNode) {
  return renderView(ui, { wrapper: queryClientWrapper(queryClient) });
}

describe('AnalyticsTopAccounts navigation', () => {
  beforeEach(() => {
    mocks.pathname = '/acme/brand-x/analytics/overview';
  });
  it.each(['brand-x', 'brand-y', '~'])(
    'preserves %s over the last selected brand',
    async (scope) => {
      mocks.pathname = `/acme/${scope}/analytics/overview`;
      render(<AnalyticsTopAccounts />);
      expect(
        await screen.findByRole('link', { name: 'View all' }),
      ).toHaveAttribute('href', `/acme/${scope}/analytics/accounts`);
      expect(screen.getByRole('link', { name: /Account one/ })).toHaveAttribute(
        'href',
        `/acme/${scope}/analytics/accounts/account-1?startDate=2026-01-01&endDate=2026-01-07`,
      );
    },
  );
});
