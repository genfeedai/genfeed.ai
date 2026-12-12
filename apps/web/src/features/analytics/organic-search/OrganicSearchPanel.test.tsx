import { queryClientWrapper } from '@app-tests/query-client.harness';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import OrganicSearchPanel from './OrganicSearchPanel';

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ brandId: 'brand', organizationId: 'org' }),
}));
vi.mock('@/features/connectors/modal/use-connectors-modal', () => ({
  useConnectorsModalHref: () => () => '/connect',
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    searchReport: async ({ brandId }: { brandId: string }) => ({
      properties: ['sc-domain:example.com'],
      report: {
        startDate: '2026-10-01',
        endDate: '2026-10-28',
        opportunities: [
          {
            query: 'photo restyle',
            reason: 'ranking',
            position: 8,
            clicks: 2,
            impressions: 56,
            page: 'https://example.com',
            brief: `Restyle guide for ${brandId}`,
          },
        ],
      },
    }),
  }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'en',
}));
it('turns the selected brand opportunity into an editable brief only on request', async () => {
  const draft = vi.fn();
  render(<OrganicSearchPanel onBrief={draft} />, {
    wrapper: queryClientWrapper(),
  });
  fireEvent.click(screen.getByText('briefs'));
  expect(await screen.findByText('photo restyle')).toBeInTheDocument();
  expect(draft).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'use' }));
  expect(draft).toHaveBeenCalledWith('Restyle guide for brand');
});
