import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AssetDeepLink from './asset-deep-link';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  assetId: 'asset-1' as string | null,
  brand: { brandId: 'brand-1', organizationId: 'org-1', isReady: true },
  close: vi.fn(),
  findByIds: vi.fn(),
  getService: vi.fn(),
  open: vi.fn(),
  pathname: '/org/brand/library/assets',
}));
vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useSearchParams: () =>
    new URLSearchParams(mocks.assetId ? { asset: mocks.assetId } : {}),
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => mocks.brand,
}));
vi.mock(
  '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar',
  () => ({
    useIngredientSidebar: () => ({
      closeIngredientSidebar: mocks.close,
      openIngredientSidebar: mocks.open,
    }),
  }),
);
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getService,
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

function renderLink(client = createTestQueryClient()) {
  return render(<AssetDeepLink />, { wrapper: queryClientWrapper(client) });
}

const ingredient = {
  id: 'asset-1',
  brandId: 'brand-1',
  organizationId: 'org-1',
  isDeleted: false,
};

describe('AssetDeepLink', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.assetId = 'asset-1';
    mocks.pathname = '/org/brand/library/assets';
    mocks.brand = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      isReady: true,
    };
    mocks.getService.mockResolvedValue({ findByIds: mocks.findByIds });
    mocks.findByIds.mockResolvedValue([ingredient]);
  });

  it('selects the exact asset into the sidebar in the current brand', async () => {
    renderLink();
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith(ingredient));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('consumes an opened link without losing the folder, type or hash', async () => {
    const previousUrl = window.location.href;
    try {
      window.history.replaceState(
        null,
        '',
        '/org/brand/library/assets?type=image&asset=asset-1&folder=hero#preview',
      );
      renderLink();
      await waitFor(() =>
        expect(window.location.search).toBe('?type=image&folder=hero'),
      );
      expect(window.location.hash).toBe('#preview');
    } finally {
      window.history.replaceState(null, '', previousUrl);
    }
  });

  it('closes the asset and reports it unavailable once a refresh finds it deleted', async () => {
    const client = createTestQueryClient();
    renderLink(client);
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith(ingredient));

    mocks.findByIds.mockResolvedValue([{ ...ingredient, isDeleted: true }]);
    await act(async () => {
      await client.refetchQueries();
      // React Query notifies observers on the next tick.
      await new Promise((resolve) => setImmediate(resolve));
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This asset is unavailable',
    );
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it('reports an empty batch as unavailable instead of waiting indefinitely', async () => {
    mocks.findByIds.mockResolvedValue([]);
    renderLink();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This asset is unavailable',
    );
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('aborts a lookup still in flight on unmount', async () => {
    mocks.findByIds.mockImplementation(() => new Promise(() => {}));
    const { unmount } = renderLink();
    await waitFor(() => expect(mocks.findByIds).toHaveBeenCalledTimes(1));
    const signal: AbortSignal = mocks.findByIds.mock.calls[0][1];
    unmount();
    expect(signal.aborted).toBe(true);
  });

  it.each([
    { ...ingredient, brandId: 'other-brand' },
    { ...ingredient, organizationId: 'other-org' },
    { ...ingredient, isDeleted: true },
    { ...ingredient, id: 'other-asset' },
  ])(
    'does not open a deleted, mismatched, or out-of-scope asset: %j',
    async (record) => {
      mocks.findByIds.mockResolvedValue([record]);
      renderLink();
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This asset is unavailable',
      );
      expect(mocks.open).not.toHaveBeenCalled();
    },
  );

  it('opens an asset from any brand on the organization Library', async () => {
    mocks.pathname = '/org/~/library/assets';
    mocks.brand = { brandId: '', organizationId: 'org-1', isReady: true };
    mocks.findByIds.mockResolvedValue([
      { ...ingredient, brandId: 'other-brand' },
    ]);
    renderLink();
    await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1));
  });

  it('still rejects another organization asset on the organization Library', async () => {
    mocks.pathname = '/org/~/library/assets';
    mocks.brand = { brandId: '', organizationId: 'org-1', isReady: true };
    mocks.findByIds.mockResolvedValue([
      { ...ingredient, organizationId: 'other' },
    ]);
    renderLink();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('does not fetch until brand context is ready', async () => {
    mocks.brand.isReady = false;
    const { rerender } = renderLink();
    expect(mocks.findByIds).not.toHaveBeenCalled();
    mocks.brand.isReady = true;
    rerender(<AssetDeepLink />);
    await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1));
  });

  it('ignores stale responses after the requested asset changes', async () => {
    let complete: (records: (typeof ingredient)[]) => void = () => undefined;
    mocks.findByIds.mockReturnValueOnce(
      new Promise<(typeof ingredient)[]>((resolve) => {
        complete = resolve;
      }),
    );
    const { rerender } = renderLink();
    await waitFor(() => expect(mocks.findByIds).toHaveBeenCalledTimes(1));
    mocks.assetId = null;
    rerender(<AssetDeepLink />);
    complete([ingredient]);
    await waitFor(() =>
      expect(mocks.findByIds.mock.calls[0][1].aborted).toBe(true),
    );
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('retries a failed first lookup without flashing the unavailable error', async () => {
    mocks.findByIds
      .mockRejectedValueOnce(new Error('Request failed with status code 404'))
      .mockResolvedValueOnce([ingredient]);
    renderLink();
    await waitFor(() => expect(mocks.findByIds).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBeInTheDocument();
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith(ingredient), {
      timeout: 3000,
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports the asset unavailable only after every lookup attempt failed', async () => {
    mocks.findByIds.mockRejectedValue(new Error('Request failed'));
    renderLink();
    expect(
      await screen.findByRole('alert', {}, { timeout: 3000 }),
    ).toHaveTextContent('This asset is unavailable');
    expect(mocks.findByIds).toHaveBeenCalledTimes(3);
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('waits for the brand scope instead of reporting the asset unavailable', async () => {
    mocks.brand = { brandId: '', organizationId: 'org-1', isReady: true };
    const { rerender } = renderLink();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mocks.findByIds).not.toHaveBeenCalled();
    mocks.brand = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      isReady: true,
    };
    rerender(<AssetDeepLink />);
    await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1));
  });

  it('rejects a malformed identifier even while brand context is not ready', async () => {
    mocks.brand.isReady = false;
    mocks.assetId = '../../users';
    renderLink();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This asset is unavailable',
    );
    expect(mocks.getService).not.toHaveBeenCalled();
  });

  it('clears a stale error when the asset changes to a valid id before the scope is ready', async () => {
    mocks.assetId = '../../users';
    const { rerender } = renderLink();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    mocks.brand.isReady = false;
    mocks.assetId = 'asset-1';
    rerender(<AssetDeepLink />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('does nothing without an asset query and rejects malformed identifiers locally', async () => {
    mocks.assetId = null;
    const { rerender } = renderLink();
    expect(mocks.getService).not.toHaveBeenCalled();
    mocks.assetId = '../../users';
    rerender(<AssetDeepLink />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This asset is unavailable',
    );
    expect(mocks.getService).not.toHaveBeenCalled();
  });
  it('opens the cached asset at once when the same link is followed again', async () => {
    const client = createTestQueryClient();
    const firstVisit = renderLink(client);
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith(ingredient));
    firstVisit.unmount();
    mocks.open.mockClear();

    mocks.findByIds.mockImplementation(() => new Promise(() => {}));
    renderLink(client);

    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith(ingredient));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('never opens a cached asset under another organization', async () => {
    const client = createTestQueryClient();
    const firstVisit = renderLink(client);
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith(ingredient));
    firstVisit.unmount();
    mocks.open.mockClear();

    mocks.brand = {
      brandId: 'brand-1',
      organizationId: 'org-2',
      isReady: true,
    };
    mocks.findByIds.mockImplementation(() => new Promise(() => {}));
    renderLink(client);

    expect(screen.getByRole('status')).toHaveTextContent('Opening');
    expect(mocks.open).not.toHaveBeenCalled();
  });
});
