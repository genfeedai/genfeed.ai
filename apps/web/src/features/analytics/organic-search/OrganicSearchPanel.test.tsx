import { queryClientWrapper } from '@app-tests/query-client.harness';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import OrganicSearchPanel from './OrganicSearchPanel';

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ brandId: 'brand', organizationId: 'org' }),
}));
vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => () => '/connect',
}));
const outage = vi.hoisted(() => ({ active: false }));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    searchReport: async ({
      brandId,
      days,
      propertiesOnly,
      archive,
      siteUrl,
    }: {
      brandId: string;
      days?: number;
      propertiesOnly?: boolean;
      archive?: boolean;
      siteUrl?: string;
    }) => {
      if (outage.active) {
        if (propertiesOnly) return { properties: ['sc-domain:example.com'] };
        if (archive && siteUrl === 'sc-domain:example.com')
          return { archive: [] };
        throw new Error('Google unavailable');
      }
      return {
        properties: ['sc-domain:example.com'],
        report: {
          siteUrl: 'sc-domain:example.com',
          current: { clicks: 20, impressions: 100, ctr: 0.2, position: 4 },
          previous: { clicks: 10, impressions: 100, ctr: 0.1, position: 5 },
          generativeAi: {
            current: { clicks: 3, impressions: 12, ctr: 0.25 },
            previous: null,
          },
          queries: [],
          daily: [
            {
              keys: [`Day of ${days}-day report`],
              clicks: 4,
              impressions: 25,
              ctr: 0.16,
              position: 2,
            },
          ],
          sitemaps: [],
          audits: [],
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
      };
    },
  }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: { days: number }) =>
    key === 'days' ? `${values?.days} days` : key,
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

it('separates AI metrics and exposes daily history on the analytics view', async () => {
  render(<OrganicSearchPanel />, { wrapper: queryClientWrapper() });
  fireEvent.click(screen.getByText('title'));
  expect(await screen.findByText('aiSearch')).toBeInTheDocument();
  expect(screen.getByText('25%')).toBeInTheDocument();
  expect(screen.getByText('20%')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'archive' }));
  expect(await screen.findByText('noArchive')).toBeInTheDocument();
});

it('keeps archive downloads available when the first live report fails', async () => {
  outage.active = true;
  try {
    render(<OrganicSearchPanel />, { wrapper: queryClientWrapper() });
    fireEvent.click(screen.getByText('title'));
    expect(
      await screen.findByRole('heading', { name: 'failed' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'retry' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'archive' }));
    expect(await screen.findByText('noArchive')).toBeInTheDocument();
  } finally {
    outage.active = false;
  }
});

it('selects the independent report period and all five breakdowns from menus', async () => {
  const user = userEvent.setup();
  render(<OrganicSearchPanel />, { wrapper: queryClientWrapper() });
  await user.click(screen.getByText('title'));
  await user.click(await screen.findByRole('button', { name: /28 days/ }));
  expect(screen.getByRole('menuitemradio', { name: '7 days' })).toBeVisible();
  await user.click(screen.getByRole('menuitemradio', { name: '90 days' }));
  expect(await screen.findByRole('button', { name: /90 days/ })).toBeVisible();
  await user.click(await screen.findByRole('button', { name: /queries/ }));
  for (const name of ['queries', 'pages', 'countries', 'devices', 'daily'])
    expect(screen.getByRole('menuitemradio', { name })).toBeVisible();
  await user.click(screen.getByRole('menuitemradio', { name: 'daily' }));
  expect(screen.getByRole('button', { name: 'label: daily' })).toBeVisible();
  expect(await screen.findByText('Day of 90-day report')).toBeVisible();
});
