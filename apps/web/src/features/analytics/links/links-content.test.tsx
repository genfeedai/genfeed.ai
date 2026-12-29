import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { AnalyticsProvider } from '@contexts/analytics/analytics-context';
import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LinksContent from './links-content';

const mocks = vi.hoisted(() => ({
  createLink: vi.fn(),
  getResults: vi.fn(),
  listLinks: vi.fn(),
  notifyError: vi.fn(),
  copy: vi.fn(),
  role: 'owner',
  setLinkActive: vi.fn(),
  settings: { isLinkTrackingEnabled: true },
  updateSettings: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => mocks,
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  toBrandListParams: ({ brandId }: { brandId?: string }) =>
    brandId ? { brandId } : {},
  useCollectionScope: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'brand',
  }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/org/brand${path}` }),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({
    isLoading: false,
    settings: mocks.settings,
    updateSettings: mocks.updateSettings,
  }),
}));

vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => mocks.role,
}));

vi.mock('@services/core/clipboard.service', () => ({
  ClipboardService: { getInstance: () => ({ copyToClipboard: mocks.copy }) },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.notifyError, success: vi.fn() }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/org/brand/analytics/links',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

const LINK = {
  campaignName: 'launch',
  createdAt: '2026-12-01T00:00:00.000Z',
  id: 'link-1',
  isActive: true,
  originalUrl: 'https://example.com/pricing',
  platform: 'twitter',
  postId: 'post-1',
  shortCode: 'abc',
  shortUrl: 'https://s.test/abc',
  stats: { totalClicks: 12, uniqueClicks: 9 },
};

const RESULTS = {
  campaigns: [{ clicks: 7, key: 'launch', uniqueClicks: 5 }],
  clicksByDate: [],
  platforms: [{ clicks: 12, key: 'twitter', uniqueClicks: 9 }],
  posts: [
    {
      brandId: 'brand-1',
      clicks: 12,
      label: 'Pricing is live',
      platform: 'twitter',
      postId: 'post-1',
      uniqueClicks: 9,
    },
  ],
  referrers: [{ clicks: 4, key: 'direct', uniqueClicks: 4 }],
  totals: { clicks: 345, uniqueClicks: 210 },
};

function renderLinks() {
  return render(
    <AnalyticsProvider>
      <LinksContent />
    </AnalyticsProvider>,
    { wrapper: queryClientWrapper(createTestQueryClient()) },
  );
}

describe('LinksContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.role = 'owner';
    mocks.settings = { isLinkTrackingEnabled: true };
    mocks.getResults.mockResolvedValue(RESULTS);
    mocks.listLinks.mockResolvedValue({
      links: [LINK],
      total: 1,
      totalPages: 1,
    });
  });

  it('shows the totals, the rankings and each link', async () => {
    renderLinks();

    expect(await screen.findByText('345')).toBeInTheDocument();
    expect(screen.getByText('210')).toBeInTheDocument();
    expect(screen.getByText('Pricing is live')).toBeInTheDocument();
    expect(screen.getByText('Direct')).toBeInTheDocument();
    expect(await screen.findByText('https://s.test/abc')).toBeInTheDocument();
    expect(screen.getByText('1 link')).toBeInTheDocument();
    expect(screen.getByText('https://example.com/pricing')).toBeInTheDocument();
    expect(mocks.getResults.mock.calls[0][0]).toMatchObject({
      brandId: 'brand-1',
    });
  });

  it('leaves the page title to the page header', async () => {
    renderLinks();
    await screen.findByText('https://s.test/abc');

    // The analytics header already names the page "Short links"; a second
    // heading inside the page repeated it.
    expect(screen.queryByRole('heading', { name: 'Short links' })).toBeNull();
    expect(screen.getByRole('button', { name: 'New link' })).toBeVisible();
  });

  it('offers a retry when the results cannot be loaded', async () => {
    mocks.getResults.mockRejectedValueOnce(new Error('down'));
    renderLinks();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    );

    expect(await screen.findByText('345')).toBeInTheDocument();
  });

  it('creates a link, copies it and reloads the list', async () => {
    mocks.createLink.mockResolvedValue({
      ...LINK,
      id: 'link-2',
      shortUrl: 'https://s.test/new',
    });
    renderLinks();
    await screen.findByText('https://s.test/abc');
    mocks.listLinks.mockResolvedValue({
      links: [LINK, { ...LINK, id: 'link-2', shortUrl: 'https://s.test/new' }],
      total: 2,
      totalPages: 1,
    });

    await userEvent.click(screen.getByRole('button', { name: 'New link' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: /Destination/i }),
      'https://example.com/new',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create link' }));

    expect(await screen.findByText('https://s.test/new')).toBeInTheDocument();
    expect(mocks.createLink).toHaveBeenCalledWith({
      brandId: 'brand-1',
      url: 'https://example.com/new',
    });
    expect(mocks.copy).toHaveBeenCalledWith('https://s.test/new');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the dialog open with the reason when creating fails', async () => {
    mocks.createLink.mockRejectedValue(new Error('down'));
    renderLinks();

    await userEvent.click(screen.getByRole('button', { name: 'New link' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: /Destination/i }),
      'https://example.com/new',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create link' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('turns automatic short links off for the organization', async () => {
    renderLinks();

    await userEvent.click(screen.getByRole('switch'));

    expect(mocks.updateSettings).toHaveBeenCalledWith(
      'isLinkTrackingEnabled',
      false,
    );
  });

  it('says so when the organization setting cannot be saved', async () => {
    mocks.updateSettings.mockRejectedValueOnce(new Error('down'));
    renderLinks();

    await userEvent.click(screen.getByRole('switch'));

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
  });

  it('does not let a member change the organization setting', () => {
    mocks.role = 'member';
    renderLinks();

    expect(screen.getByRole('switch')).toBeDisabled();
  });
});
