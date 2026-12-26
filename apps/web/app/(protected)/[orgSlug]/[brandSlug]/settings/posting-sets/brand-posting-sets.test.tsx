import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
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
import BrandPostingSets from './brand-posting-sets';

const CREDENTIALS = [
  {
    externalHandle: 'ready-account',
    id: 'credential-ready',
    isConnected: true,
    platform: 'twitter',
  },
  {
    externalHandle: 'second-account',
    id: 'credential-second',
    isConnected: true,
    platform: 'linkedin',
  },
];

/** A Facebook login that shared no Page: it only reads ads. */
const ADS_ONLY_LOGIN = {
  externalName: 'Person',
  id: 'credential-ads',
  isConnected: true,
  platform: 'facebook',
};

const mocks = vi.hoisted(() => ({
  brandDetail: {} as Record<string, unknown>,
  error: vi.fn(),
  findAll: vi.fn(),
  handleRefreshBrand: vi.fn(),
  postingSetsService: {} as Record<string, unknown>,
  remove: vi.fn(),
  save: vi.fn(),
  success: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/hooks/pages/use-brand-detail/use-brand-detail', () => ({
  useBrandDetail: () => mocks.brandDetail,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => mocks.postingSetsService,
}));

vi.mock('@services/content/posting-sets.service', () => ({
  PostingSetsService: { getInstance: () => mocks.postingSetsService },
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

describe('BrandPostingSets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brandDetail = {
      brand: { credentials: CREDENTIALS },
      brandId: 'brand-1',
      handleRefreshBrand: mocks.handleRefreshBrand,
      hasBrandId: true,
      isLoading: false,
    };
    mocks.findAll.mockResolvedValue([]);
    mocks.handleRefreshBrand.mockResolvedValue(undefined);
    mocks.save.mockResolvedValue({
      id: 'set-new',
      label: 'Launch accounts',
      targets: [],
    });
    mocks.remove.mockResolvedValue(undefined);
    Object.assign(mocks.postingSetsService, {
      delete: mocks.remove,
      findAll: mocks.findAll,
      post: mocks.save,
    });
  });

  it('lists the sets as a table with their channels and status', async () => {
    mocks.findAll.mockResolvedValue([
      {
        id: 'set-1',
        label: 'Evening accounts',
        targets: [{ credentialId: 'credential-ready', platform: 'twitter' }],
        validation: {
          signatures: [],
          state: 'WARNING',
          targets: [
            {
              credentialId: 'credential-ready',
              issues: [],
              state: 'disconnected',
              targetKey: 'twitter:credential-ready',
            },
          ],
        },
      },
      { id: 'set-2', label: 'Morning accounts', targets: [] },
    ]);

    render(<BrandPostingSets />, { wrapper: queryClientWrapper() });

    expect(await screen.findByText('Evening accounts')).toBeVisible();
    expect(screen.getByRole('main', { name: 'Posting sets' })).toBeVisible();
    expect(screen.getByText('disconnected')).toBeVisible();
    expect(screen.getByText('Ready')).toBeVisible();
    expect(
      within(screen.getByTestId('page-header-primary')).getByRole('button', {
        name: 'Create Set',
      }),
    ).toBeVisible();
  });

  it('shows the empty state once the read finishes', async () => {
    render(<BrandPostingSets />, { wrapper: queryClientWrapper() });

    expect(await screen.findByText('No posting sets yet')).toBeVisible();
  });

  it('reloads the brand and the sets from the Refresh button', async () => {
    render(<BrandPostingSets />, { wrapper: queryClientWrapper() });
    expect(await screen.findByText('No posting sets yet')).toBeVisible();
    mocks.findAll.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => {
      expect(mocks.findAll).toHaveBeenCalledTimes(1);
    });
    expect(mocks.handleRefreshBrand).toHaveBeenCalledTimes(1);
  });

  it('narrows the table by name from the search field', async () => {
    mocks.findAll.mockResolvedValue([
      { id: 'set-1', label: 'Evening accounts', targets: [] },
      { id: 'set-2', label: 'Morning accounts', targets: [] },
    ]);
    render(<BrandPostingSets />, { wrapper: queryClientWrapper() });
    expect(await screen.findByText('Evening accounts')).toBeVisible();
    const search = screen.getByRole('textbox', { name: 'Search sets' });

    fireEvent.change(search, { target: { value: 'morning' } });

    await waitFor(() =>
      expect(screen.queryByText('Evening accounts')).toBeNull(),
    );
    expect(screen.getByText('Morning accounts')).toBeVisible();

    fireEvent.change(search, { target: { value: 'nothing-here' } });

    expect(await screen.findByText('No sets match your search.')).toBeVisible();
    expect(screen.queryByText('No posting sets yet')).toBeNull();
  });

  it('paints cached sets at once when coming back while they revalidate', async () => {
    mocks.findAll.mockResolvedValue([
      { id: 'set-1', label: 'Evening accounts', targets: [] },
    ]);
    const client = createTestQueryClient();
    const firstVisit = render(<BrandPostingSets />, {
      wrapper: queryClientWrapper(client),
    });
    expect(await screen.findByText('Evening accounts')).toBeVisible();
    firstVisit.unmount();

    mocks.findAll.mockReturnValue(new Promise(() => {}));
    render(<BrandPostingSets />, { wrapper: queryClientWrapper(client) });

    expect(screen.getByText('Evening accounts')).toBeVisible();
  });

  it('creates a set from the dialog with the chosen accounts', async () => {
    render(<BrandPostingSets />, { wrapper: queryClientWrapper() });
    await screen.findByText('No posting sets yet');

    fireEvent.click(
      within(screen.getByTestId('page-header-primary')).getByRole('button', {
        name: 'Create Set',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    const createButton = within(dialog).getByRole('button', {
      name: 'Create Set',
    });
    expect(createButton).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText('Label'), {
      target: { value: 'Launch accounts' },
    });
    fireEvent.click(within(dialog).getByLabelText(/@ready-account/));
    expect(createButton).toBeEnabled();
    fireEvent.click(createButton);

    await waitFor(() => {
      expect(mocks.save).toHaveBeenCalledWith({
        brandId: 'brand-1',
        label: 'Launch accounts',
        targets: [
          {
            credentialId: 'credential-ready',
            order: 0,
            platform: 'twitter',
            targetKey: 'twitter:credential-ready',
          },
        ],
      });
    });
    expect(mocks.success).toHaveBeenCalledWith('Posting set created.');
    expect(await screen.findByText('Launch accounts')).toBeVisible();
  });

  it('reports a failed create and keeps the dialog open', async () => {
    mocks.save.mockRejectedValueOnce(new Error('nope'));
    render(<BrandPostingSets />, { wrapper: queryClientWrapper() });
    await screen.findByText('No posting sets yet');

    fireEvent.click(
      within(screen.getByTestId('page-header-primary')).getByRole('button', {
        name: 'Create Set',
      }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Label'), {
      target: { value: 'Launch accounts' },
    });
    fireEvent.click(within(dialog).getByLabelText(/@ready-account/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create Set' }));

    await waitFor(() => {
      expect(mocks.error).toHaveBeenCalledWith(
        'Could not create the posting set.',
      );
    });
    expect(screen.getByRole('dialog')).toBeVisible();
  });

  it('deletes a set from its row', async () => {
    mocks.findAll.mockResolvedValue([
      { id: 'set-1', label: 'Evening accounts', targets: [] },
    ]);
    render(<BrandPostingSets />, { wrapper: queryClientWrapper() });
    await screen.findByText('Evening accounts');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(screen.queryByText('Evening accounts')).not.toBeInTheDocument();
    });
    expect(mocks.remove).toHaveBeenCalledWith('set-1');
    expect(mocks.success).toHaveBeenCalledWith('Posting set deleted.');
  });

  it('reports a real load failure', async () => {
    mocks.findAll.mockRejectedValue(new Error('boom'));
    render(<BrandPostingSets />, { wrapper: queryClientWrapper() });

    await waitFor(() => {
      expect(mocks.error).toHaveBeenCalledWith('Could not load posting sets.');
    });
  });

  it('ignores a request that was called off', async () => {
    const aborted = new Error('The operation was aborted');
    aborted.name = 'AbortError';
    mocks.findAll.mockRejectedValue(aborted);
    render(<BrandPostingSets />, { wrapper: queryClientWrapper() });

    await screen.findByText('No posting sets yet');
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it.each([
    ['there is none to pick', []],
    ['the only login reads ads', [ADS_ONLY_LOGIN]],
  ])(
    'tells the operator to connect an account when %s',
    async (_case, credentials) => {
      mocks.brandDetail = {
        ...mocks.brandDetail,
        brand: { credentials },
      };
      render(<BrandPostingSets />, { wrapper: queryClientWrapper() });
      await screen.findByText('No posting sets yet');

      fireEvent.click(
        within(screen.getByTestId('page-header-primary')).getByRole('button', {
          name: 'Create Set',
        }),
      );

      expect(
        await screen.findByText(
          'Connect a social account to include it in a posting set.',
        ),
      ).toBeVisible();
    },
  );

  it('shows an error for an invalid brand and offers no Create Set while the brand is missing', () => {
    mocks.brandDetail = { ...mocks.brandDetail, hasBrandId: false };
    const { rerender } = render(<BrandPostingSets />, {
      wrapper: queryClientWrapper(),
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid brand ID.');
    expect(
      screen.getByRole('main', { name: 'Posting sets' }),
    ).toBeInTheDocument();

    mocks.brandDetail = {
      ...mocks.brandDetail,
      brand: null,
      hasBrandId: true,
    };
    rerender(<BrandPostingSets />);
    expect(screen.getByRole('alert')).toHaveTextContent('Brand not found.');
    expect(screen.queryByRole('button', { name: 'Create Set' })).toBeNull();
  });
});
