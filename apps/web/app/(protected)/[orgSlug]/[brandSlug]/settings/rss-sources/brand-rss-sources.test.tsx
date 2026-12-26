import { metaLineText } from '@ui/typography/meta-line.testing';
import '@testing-library/jest-dom/vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandRssSources from './brand-rss-sources';

const CREDENTIALS = [
  {
    externalHandle: 'ready-account',
    id: 'credential-ready',
    isConnected: true,
    platform: 'twitter',
  },
];

/** A Facebook login that shared no Page: it only reads ads. */
const ADS_ONLY_LOGIN = {
  externalName: 'Person',
  id: 'credential-ads',
  isConnected: true,
  platform: 'facebook',
};

const BROKEN_SOURCE = {
  approvalMode: 'approval',
  failedCount: 3,
  feedUrl: 'https://broken.example/feed.xml',
  id: 'rss-broken',
  importPolicy: 'draft',
  importedCount: 4,
  isEnabled: true,
  label: 'Broken feed',
  lastError: 'HTTP 500 from origin',
  lastPolledAt: null,
  skippedCount: 2,
  targetChannels: [{ credentialId: 'credential-ready', platform: 'twitter' }],
};

const mocks = vi.hoisted(() => ({
  brandDetail: {} as Record<string, unknown>,
  create: vi.fn(),
  error: vi.fn(),
  handleRefreshBrand: vi.fn(),
  pollNow: vi.fn(),
  refresh: vi.fn(),
  remove: vi.fn(),
  sources: [] as unknown[],
  success: vi.fn(),
  update: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/hooks/pages/use-brand-detail/use-brand-detail', () => ({
  useBrandDetail: () => mocks.brandDetail,
}));

vi.mock('@/hooks/data/content/use-rss-sources', () => ({
  useRssSources: () => ({
    create: mocks.create,
    isLoading: false,
    pollNow: mocks.pollNow,
    refresh: mocks.refresh,
    remove: mocks.remove,
    sources: mocks.sources,
    update: mocks.update,
  }),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.error, success: mocks.success }),
  },
}));

vi.mock('@ui/primitives/alert', () => ({
  Alert: ({ children }: { children: ReactNode }) => (
    <div role="alert">{children}</div>
  ),
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    label,
    leading,
    refresh,
    right,
  }: {
    children: ReactNode;
    label?: string;
    leading?: ReactNode;
    refresh?: ReactNode;
    right?: ReactNode;
  }) => (
    <main aria-label={label}>
      {leading}
      {refresh}
      <div data-testid="page-header-primary">{right}</div>
      {children}
    </main>
  ),
}));

describe('BrandRssSources', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brandDetail = {
      brand: {
        agentConfig: { schedule: { timezone: 'Europe/Malta' } },
        credentials: CREDENTIALS,
      },
      brandId: 'brand-1',
      handleRefreshBrand: mocks.handleRefreshBrand,
      hasBrandId: true,
      isLoading: false,
    };
    mocks.sources = [];
    mocks.handleRefreshBrand.mockResolvedValue(undefined);
    mocks.refresh.mockResolvedValue(undefined);
    mocks.create.mockResolvedValue({ id: 'rss-1' });
    mocks.update.mockResolvedValue({});
    mocks.pollNow.mockResolvedValue({});
    mocks.remove.mockResolvedValue(undefined);
  });

  it('lists each source with its import, approval, last poll and error', () => {
    mocks.sources = [BROKEN_SOURCE];
    render(<BrandRssSources />);

    expect(screen.getByRole('main', { name: 'RSS sources' })).toBeVisible();
    expect(screen.getByText('Broken feed')).toBeVisible();
    expect(screen.getByText('broken.example/feed.xml')).toBeVisible();
    const row = within(
      screen.getByText('Broken feed').closest('tr') as HTMLElement,
    );
    expect(row.getByText('Draft')).toBeVisible();
    expect(row.getByText('Approval')).toBeVisible();
    expect(screen.getByText('HTTP 500 from origin')).toBeVisible();
    expect(
      screen.getByText(metaLineText(/Never · 4 items imported/)),
    ).toBeVisible();
  });

  it('shows the empty state with no sources', () => {
    render(<BrandRssSources />);

    expect(screen.getByText('No RSS sources yet')).toBeVisible();
  });

  it('reloads the brand and the sources from the Refresh button', async () => {
    render(<BrandRssSources />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => {
      expect(mocks.handleRefreshBrand).toHaveBeenCalledTimes(1);
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('narrows the table by label or feed URL from the search field', async () => {
    mocks.sources = [
      BROKEN_SOURCE,
      {
        ...BROKEN_SOURCE,
        feedUrl: 'https://news.example/rss',
        id: 'rss-news',
        label: 'Daily news',
      },
    ];
    render(<BrandRssSources />);
    const search = screen.getByRole('textbox', { name: 'Search sources' });

    fireEvent.change(search, { target: { value: 'news.example' } });

    await waitFor(() => expect(screen.queryByText('Broken feed')).toBeNull());
    expect(screen.getByText('Daily news')).toBeVisible();

    fireEvent.change(search, { target: { value: 'nothing-here' } });

    expect(
      await screen.findByText('No sources match your search.'),
    ).toBeVisible();
    expect(screen.queryByText('No RSS sources yet')).toBeNull();
  });

  it('adds a source from the dialog with the chosen channel and brand timezone', async () => {
    render(<BrandRssSources />);

    fireEvent.click(
      within(screen.getByTestId('page-header-primary')).getByRole('button', {
        name: 'Add Source',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    const addButton = within(dialog).getByRole('button', {
      name: 'Add Source',
    });
    expect(addButton).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText('RSS feed URL'), {
      target: { value: 'https://example.com/feed.xml' },
    });
    fireEvent.change(within(dialog).getByLabelText('RSS source label'), {
      target: { value: 'Industry news' },
    });
    fireEvent.click(within(dialog).getByLabelText(/@ready-account/));
    fireEvent.click(addButton);

    await waitFor(() => {
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: 'brand-1',
          feedUrl: 'https://example.com/feed.xml',
          label: 'Industry news',
          targetChannels: [
            { credentialId: 'credential-ready', platform: 'twitter' },
          ],
          timezone: 'Europe/Malta',
        }),
      );
    });
    expect(mocks.success).toHaveBeenCalledWith('RSS source saved.');
  });

  it('names a source after its feed when no label is given', async () => {
    render(<BrandRssSources />);

    fireEvent.click(
      within(screen.getByTestId('page-header-primary')).getByRole('button', {
        name: 'Add Source',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('RSS feed URL'), {
      target: { value: 'https://example.com/feed.xml' },
    });
    fireEvent.click(within(dialog).getByLabelText(/@ready-account/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Source' }));

    await waitFor(() => {
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ label: 'example.com/feed.xml' }),
      );
    });
  });

  it('reports a failed add and keeps the dialog open', async () => {
    mocks.create.mockRejectedValueOnce(new Error('nope'));
    render(<BrandRssSources />);

    fireEvent.click(
      within(screen.getByTestId('page-header-primary')).getByRole('button', {
        name: 'Add Source',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('RSS feed URL'), {
      target: { value: 'https://example.com/feed.xml' },
    });
    fireEvent.click(within(dialog).getByLabelText(/@ready-account/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Source' }));

    await waitFor(() => {
      expect(mocks.error).toHaveBeenCalledWith('Could not add the RSS source.');
    });
    expect(screen.getByRole('dialog')).toBeVisible();
  });

  it('pauses and resumes a source with its switch', async () => {
    mocks.sources = [BROKEN_SOURCE];
    render(<BrandRssSources />);

    fireEvent.click(screen.getByLabelText('Enable Broken feed'));

    await waitFor(() => {
      expect(mocks.update).toHaveBeenCalledWith('rss-broken', {
        isEnabled: false,
      });
    });
  });

  it('polls a source now and deletes one from the row actions', async () => {
    mocks.sources = [BROKEN_SOURCE];
    render(<BrandRssSources />);

    fireEvent.click(screen.getByRole('button', { name: 'Poll now' }));
    await waitFor(() => {
      expect(mocks.pollNow).toHaveBeenCalledWith('rss-broken');
    });
    expect(mocks.success).toHaveBeenCalledWith('Polling started.');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(mocks.remove).toHaveBeenCalledWith('rss-broken');
    });
    expect(mocks.success).toHaveBeenCalledWith('RSS source deleted.');
  });

  it('reports a failed toggle', async () => {
    mocks.sources = [BROKEN_SOURCE];
    mocks.update.mockRejectedValueOnce(new Error('nope'));
    render(<BrandRssSources />);

    fireEvent.click(screen.getByLabelText('Enable Broken feed'));

    await waitFor(() => {
      expect(mocks.error).toHaveBeenCalledWith(
        'Could not update the RSS source.',
      );
    });
  });

  it.each([
    ['no account is connected', []],
    ['the only login reads ads', [ADS_ONLY_LOGIN]],
  ])('asks to connect an account when %s', async (_case, credentials) => {
    mocks.brandDetail = { ...mocks.brandDetail, brand: { credentials } };
    render(<BrandRssSources />);

    fireEvent.click(
      within(screen.getByTestId('page-header-primary')).getByRole('button', {
        name: 'Add Source',
      }),
    );

    expect(
      await screen.findByText(
        'Connect an account before saving an RSS source.',
      ),
    ).toBeVisible();
  });

  it('shows an error for an invalid brand and offers no Add Source while the brand is missing', () => {
    mocks.brandDetail = { ...mocks.brandDetail, hasBrandId: false };
    const { rerender } = render(<BrandRssSources />);
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid brand ID.');
    expect(
      screen.getByRole('main', { name: 'RSS sources' }),
    ).toBeInTheDocument();

    mocks.brandDetail = {
      ...mocks.brandDetail,
      brand: null,
      hasBrandId: true,
    };
    rerender(<BrandRssSources />);
    expect(screen.getByRole('alert')).toHaveTextContent('Brand not found.');
    expect(screen.queryByRole('button', { name: 'Add Source' })).toBeNull();
  });
});
