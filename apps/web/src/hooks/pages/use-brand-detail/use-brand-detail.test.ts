import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { AssetCategory, AssetScope } from '@genfeedai/contracts';
import { BRAND_HANDLE_FORMAT_MESSAGE } from '@genfeedai/contracts/constants';
import type { IBrand } from '@genfeedai/contracts/interfaces';
import { createBrand } from '@genfeedai/helpers/testing/entity-fixtures';
import { Asset } from '@genfeedai/models/ingredients/asset.model';
import { Brand } from '@genfeedai/models/organization/brand.model';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';

const mockFindOne = vi.fn();
const mockPatch = vi.fn();
const mockGetService = vi.fn();
const mockCopyToClipboard = vi.fn();
const mockOpenUpload = vi.fn();
const mockOpenConfirm = vi.fn();
const mockOpenModal = vi.fn();
const mockNotifyError = vi.fn();
const mockLoggerError = vi.fn();
type AssetStatusHandler = (data: {
  assetId: string;
  status: string;
  metadata?: { category?: string; parentId?: string };
}) => void;
const mockSubscribe = vi.fn(
  (_event: string, _handler: AssetStatusHandler): (() => void) => vi.fn(),
);
const mockReplace = vi.fn();
const mockRefreshBrands = vi.fn();

const mockClipboardService = {
  copyToClipboard: mockCopyToClipboard,
};

vi.mock('next/navigation', () => ({
  useParams: vi.fn(() => ({ orgSlug: 'acme', slug: 'brand-1' })),
  usePathname: vi.fn(() => '/settings/brands/brand-1'),
  useRouter: vi.fn(() => ({
    push: vi.fn(),
    replace: (...args: unknown[]) => mockReplace(...args),
  })),
}));

// Every mocked hook/singleton below returns one stable object, matching the
// referential stability of the real context values and `getInstance()`
// singletons. Returning a fresh object per call makes effect dependencies
// change on every render and spins the hook in a render loop.
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => {
  const brandContext = {
    brands: [],
    refreshBrands: (...args: unknown[]) => mockRefreshBrands(...args),
  };
  return { useBrand: vi.fn(() => brandContext) };
});

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => {
  const socketManager = {
    subscribe: (event: string, handler: AssetStatusHandler) =>
      mockSubscribe(event, handler),
  };
  return { useSocketManager: vi.fn(() => socketManager) };
});

vi.mock('@hooks/data/elements/use-elements/use-elements', () => {
  const elements = { imageModels: [] };
  return { useElements: vi.fn(() => elements) };
});

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => {
    const confirmModal = {
      openConfirm: (...args: unknown[]) => mockOpenConfirm(...args),
    };
    // Delegate rather than capture: the factory is hoisted above the `mock*`
    // declarations, so the reference has to be resolved at call time.
    const uploadModal = {
      openUpload: (...args: unknown[]) => mockOpenUpload(...args),
    };
    return {
      useConfirmModal: vi.fn(() => confirmModal),
      useUploadModal: vi.fn(() => uploadModal),
    };
  },
);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@helpers/ui/modal/modal.helper', () => ({
  openModal: (...args: unknown[]) => mockOpenModal(...args),
}));

vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: vi.fn(() => mockClipboardService),
  },
}));

vi.mock('@genfeedai/services/core/notifications.service', () => {
  const notificationsService = {
    error: (...args: unknown[]) => mockNotifyError(...args),
    success: vi.fn(),
  };

  return {
    NotificationsService: {
      getInstance: vi.fn(() => notificationsService),
    },
  };
});

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: {
    error: (...args: unknown[]) => mockLoggerError(...args),
    info: vi.fn(),
  },
}));

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useParams, usePathname } from 'next/navigation';

describe('useBrandDetail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCopyToClipboard.mockResolvedValue(undefined);
    mockFindOne.mockResolvedValue(
      createBrand({ id: 'brand-1', scope: AssetScope.BRAND }),
    );
    mockPatch.mockResolvedValue(
      createBrand({ id: 'brand-1', scope: AssetScope.PUBLIC }),
    );
    mockGetService.mockResolvedValue({
      delete: vi.fn(),
      findOneBySlug: mockFindOne,
      patch: mockPatch,
    });
    (useAuthedService as ReturnType<typeof vi.fn>).mockReturnValue(
      mockGetService,
    );
  });

  it('derives brand id from params and loads brand data', async () => {
    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    expect(result.current.brandId).toBe('brand-1');
    expect(result.current.hasBrandId).toBe(true);
    expect(mockFindOne).toHaveBeenCalledWith('brand-1');
  });

  it('keeps the loaded brand on screen while a refresh is in flight', async () => {
    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });
    expect(result.current.isLoading).toBe(false);

    let finishRefetch: (brand: IBrand) => void = () => {};
    mockFindOne.mockImplementationOnce(
      () =>
        new Promise<IBrand>((resolve) => {
          finishRefetch = resolve;
        }),
    );
    act(() => {
      void result.current.handleRefreshBrand();
    });

    await waitFor(() => {
      expect(mockFindOne).toHaveBeenCalledTimes(2);
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.brand?.id).toBe('brand-1');

    await act(async () => {
      finishRefetch({
        id: 'brand-1',
        label: 'Refreshed',
        links: [],
      } as unknown as IBrand);
    });
    await waitFor(() => {
      expect(result.current.brand?.label).toBe('Refreshed');
    });
  });

  it('paints the cached brand at once when a settings page is opened again', async () => {
    const client = createTestQueryClient();
    const firstVisit = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(client),
    });
    await waitFor(() => {
      expect(firstVisit.result.current.brand?.id).toBe('brand-1');
    });
    firstVisit.unmount();

    mockFindOne.mockImplementationOnce(() => new Promise<IBrand>(() => {}));
    const secondVisit = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(client),
    });

    expect(secondVisit.result.current.isLoading).toBe(false);
    expect(secondVisit.result.current.brand?.id).toBe('brand-1');
  });

  it('keeps only the latest answer when refreshes overlap', async () => {
    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => {
      expect(result.current.brand?.id).toBe('brand-1');
    });

    let finishOlder: (brand: IBrand) => void = () => {};
    mockFindOne
      .mockImplementationOnce(
        () =>
          new Promise<IBrand>((resolve) => {
            finishOlder = resolve;
          }),
      )
      .mockResolvedValueOnce({
        id: 'brand-1',
        label: 'Latest',
        links: [],
      } as unknown as IBrand);

    act(() => {
      void result.current.handleRefreshBrand();
    });
    await waitFor(() => {
      expect(mockFindOne).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await result.current.handleRefreshBrand();
    });
    await act(async () => {
      finishOlder({
        id: 'brand-1',
        label: 'Stale',
        links: [],
      } as unknown as IBrand);
    });

    await waitFor(() => {
      expect(result.current.brand?.label).toBe('Latest');
    });
  });

  it('copies text via clipboard service', async () => {
    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await result.current.handleCopy('copy-me');

    expect(mockCopyToClipboard).toHaveBeenCalledWith('copy-me');
  });

  it('opens upload modal with brand details', async () => {
    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    act(() => {
      result.current.handleOpenUploadModal(AssetCategory.LOGO);
    });

    expect(mockOpenUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        category: AssetCategory.LOGO,
        parentId: 'brand-1',
        parentModel: 'Brand',
      }),
    );
  });

  describe('handleUpdateHandle', () => {
    async function renderLoadedBrand() {
      mockFindOne.mockResolvedValue({
        id: 'brand-1',
        links: [],
        scope: AssetScope.BRAND,
        slug: 'brand-1',
      });
      const hook = renderHook(() => useBrandDetail(), {
        wrapper: queryClientWrapper(),
      });
      await waitFor(() => {
        expect(hook.result.current.brand).not.toBeNull();
      });
      return hook;
    }

    it('saves the normalized handle and moves the page to the new route', async () => {
      vi.mocked(usePathname).mockReturnValue('/acme/brand-1/settings/profile');
      mockPatch.mockResolvedValue({
        id: 'brand-1',
        links: [],
        slug: 'acme-labs',
      });
      const { result } = await renderLoadedBrand();

      await act(async () => {
        await result.current.handleUpdateHandle(' @Acme-Labs ');
      });

      expect(mockPatch).toHaveBeenCalledWith('brand-1', { slug: 'acme-labs' });
      expect(mockReplace).toHaveBeenCalledWith(
        '/acme/acme-labs/settings/profile',
      );
      expect(mockRefreshBrands).toHaveBeenCalledOnce();
    });

    it('rejects a malformed handle without saving', async () => {
      const { result } = await renderLoadedBrand();

      await expect(
        result.current.handleUpdateHandle('bad_handle'),
      ).rejects.toThrow(BRAND_HANDLE_FORMAT_MESSAGE);

      expect(mockNotifyError).toHaveBeenCalledWith(BRAND_HANDLE_FORMAT_MESSAGE);
      expect(mockPatch).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('does nothing when the handle is unchanged', async () => {
      const { result } = await renderLoadedBrand();

      await act(async () => {
        await result.current.handleUpdateHandle('@brand-1');
      });

      expect(mockPatch).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('stays on the page when the save fails', async () => {
      mockPatch.mockRejectedValue(new Error('This handle is already taken.'));
      const { result } = await renderLoadedBrand();

      await act(async () => {
        await expect(
          result.current.handleUpdateHandle('taken'),
        ).rejects.toThrow();
      });

      expect(mockReplace).not.toHaveBeenCalled();
      expect(mockRefreshBrands).not.toHaveBeenCalled();
    });
  });

  describe('handleUpdateAccount scope toggle', () => {
    async function renderLoadedBrand() {
      const { result } = renderHook(() => useBrandDetail(), {
        wrapper: queryClientWrapper(),
      });

      await waitFor(() => {
        expect(result.current.brand).not.toBeNull();
      });

      return result;
    }

    it.each([
      [AssetScope.BRAND, AssetScope.PUBLIC],
      [AssetScope.PUBLIC, AssetScope.BRAND],
    ])(
      'keeps the logo and banner visible while changing %s to %s',
      async (from, to) => {
        const logoUrl = 'https://example.test/brand-logo.png';
        const bannerUrl = 'https://example.test/brand-banner.png';
        const brand = new Brand({
          ...createBrand({ id: 'brand-1', scope: from }),
          banner: new Asset({ cdnUrl: bannerUrl, id: 'banner-1' }),
          logo: new Asset({ cdnUrl: logoUrl, id: 'logo-1' }),
        });
        const { promise, resolve } = Promise.withResolvers<IBrand>();
        mockFindOne.mockResolvedValueOnce(brand);
        mockPatch.mockReturnValueOnce(promise);

        const result = await renderLoadedBrand();

        act(() => {
          void result.current.handleUpdateAccount('scope', to);
        });

        await waitFor(() => {
          expect(result.current.brand?.scope).toBe(to);
        });
        expect(result.current.isUpdating).toBe(true);
        expect(result.current.brand?.logoUrl).toBe(logoUrl);
        expect(result.current.brand?.bannerUrl).toBe(bannerUrl);

        await act(async () => {
          resolve(new Brand({ ...brand, scope: to }));
        });

        expect(result.current.isUpdating).toBe(false);
      },
    );

    it('persists the public scope when the toggle is switched on', async () => {
      const result = await renderLoadedBrand();

      await act(async () => {
        await result.current.handleUpdateAccount('scope', AssetScope.PUBLIC);
      });

      expect(mockPatch).toHaveBeenCalledWith('brand-1', {
        scope: AssetScope.PUBLIC,
      });
      expect(result.current.brand?.scope).toBe(AssetScope.PUBLIC);
      expect(mockNotifyError).not.toHaveBeenCalled();
    });

    it('persists the brand scope when the toggle is switched back off', async () => {
      mockFindOne.mockResolvedValue(
        createBrand({ id: 'brand-1', scope: AssetScope.PUBLIC }),
      );
      mockPatch.mockResolvedValue(
        createBrand({ id: 'brand-1', scope: AssetScope.BRAND }),
      );

      const result = await renderLoadedBrand();

      await act(async () => {
        await result.current.handleUpdateAccount('scope', AssetScope.BRAND);
      });

      expect(mockPatch).toHaveBeenCalledWith('brand-1', {
        scope: AssetScope.BRAND,
      });
      expect(result.current.brand?.scope).toBe(AssetScope.BRAND);
      expect(mockNotifyError).not.toHaveBeenCalled();
    });

    it('rolls the optimistic scope back and notifies when the patch fails', async () => {
      const patchError = {
        isAxiosError: true,
        message: 'Request failed with status code 400',
        response: {
          data: { message: 'Validation failed' },
          status: 400,
        },
      };
      mockPatch.mockRejectedValueOnce(patchError);

      const result = await renderLoadedBrand();

      await act(async () => {
        await expect(
          result.current.handleUpdateAccount('scope', AssetScope.PUBLIC),
        ).rejects.toBe(patchError);
      });

      expect(result.current.brand?.scope).toBe(AssetScope.BRAND);
      expect(result.current.isUpdating).toBe(false);
      expect(mockNotifyError).toHaveBeenCalledWith(
        'Some brand settings are invalid. Review them and try again.',
      );
      expect(mockLoggerError).toHaveBeenCalledWith(
        'PATCH /brands/brand-1 failed',
        expect.objectContaining({
          error: patchError,
          reportToSentry: false,
          tags: { surface: 'brand-settings' },
        }),
      );
    });

    it.each([
      {
        error: {
          isAxiosError: true,
          message: 'Request failed with status code 500',
          response: { status: 500 },
        },
        failure: 'a server failure',
      },
      {
        error: {
          isAxiosError: true,
          message: 'Network Error',
        },
        failure: 'a network failure',
      },
    ])('hides technical details for $failure', async ({ error }) => {
      mockPatch.mockRejectedValueOnce(error);

      const result = await renderLoadedBrand();

      await act(async () => {
        await expect(
          result.current.handleUpdateAccount('scope', AssetScope.PUBLIC),
        ).rejects.toBe(error);
      });

      expect(mockNotifyError).toHaveBeenCalledWith(
        'Brand settings could not be saved. Please try again.',
      );
      expect(mockLoggerError).toHaveBeenCalledWith(
        'PATCH /brands/brand-1 failed',
        expect.objectContaining({ error, reportToSentry: false }),
      );
    });
  });

  it('persists a second field edited while the first save is still in flight', async () => {
    let resolveFirstPatch: ((value: IBrand) => void) | null = null;
    const mockPatch = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<IBrand>((resolve) => {
            resolveFirstPatch = resolve;
          }),
      )
      .mockImplementation(
        async (_id: string, data: Record<string, boolean | string>) =>
          ({ ...createBrand({ id: 'brand-1' }), ...data }) as IBrand,
      );

    mockGetService.mockResolvedValue({
      delete: vi.fn(),
      findOneBySlug: mockFindOne,
      patch: mockPatch,
    });

    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    let firstSave: Promise<void> | null = null;
    let secondSave: Promise<void> | null = null;

    // Blur a second field while the first save is still in flight.
    act(() => {
      firstSave = result.current.handleUpdateAccount('label', 'New name');
      secondSave = result.current.handleUpdateAccount(
        'description',
        'New description',
      );
    });

    // The second save is queued behind the first, not dropped.
    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      resolveFirstPatch?.(createBrand({ id: 'brand-1', label: 'New name' }));
      await Promise.all([firstSave, secondSave]);
    });

    expect(mockPatch).toHaveBeenCalledTimes(2);
    expect(mockPatch).toHaveBeenNthCalledWith(1, 'brand-1', {
      label: 'New name',
    });
    expect(mockPatch).toHaveBeenNthCalledWith(2, 'brand-1', {
      description: 'New description',
    });
    expect(result.current.brand?.description).toBe('New description');
  });

  it('confirms and deletes a branding reference', async () => {
    const mockAssetDelete = vi.fn().mockResolvedValue(undefined);
    mockGetService.mockResolvedValue({
      delete: mockAssetDelete,
      findOneBySlug: mockFindOne,
      patch: mockPatch,
    });

    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    act(() => {
      result.current.handleRequestDeleteReference('asset-1');
    });

    const confirm = mockOpenConfirm.mock.calls[0][0] as {
      label: string;
      onConfirm: () => Promise<void>;
    };
    expect(confirm.label).toBe('Delete Branding Reference');

    await act(async () => {
      await confirm.onConfirm();
    });

    expect(mockAssetDelete).toHaveBeenCalledWith('asset-1');
    expect(result.current.deletingRefId).toBeNull();
  });

  it('notifies when deleting a branding reference fails', async () => {
    const mockAssetDelete = vi.fn().mockRejectedValue(new Error('boom'));
    mockGetService.mockResolvedValue({
      delete: mockAssetDelete,
      findOneBySlug: mockFindOne,
      patch: mockPatch,
    });

    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    act(() => {
      result.current.handleRequestDeleteReference('asset-1');
    });

    const confirm = mockOpenConfirm.mock.calls[0][0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirm.onConfirm();
    });

    expect(mockNotifyError).toHaveBeenCalledWith(
      'Failed to delete branding reference',
    );
  });

  it('opens the generate modal for banner and logo', async () => {
    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    act(() => {
      result.current.handleGenerateBanner();
    });
    expect(result.current.generateModalType).toBe('banner');
    expect(mockOpenModal).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleGenerateLogo();
    });
    expect(result.current.generateModalType).toBe('logo');
    expect(mockOpenModal).toHaveBeenCalledTimes(2);
  });

  it('selects a link and clears it on confirm', async () => {
    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    const link = { id: 'link-1', url: 'https://example.com' } as never;

    act(() => {
      result.current.selectLink(link);
    });
    expect(result.current.selectedLink).toEqual(link);

    mockFindOne.mockClear();
    act(() => {
      result.current.handleLinkConfirm();
    });

    expect(result.current.selectedLink).toBeNull();
    await waitFor(() => {
      expect(mockFindOne).toHaveBeenCalled();
    });
  });

  it('maps connected credentials into social connections', async () => {
    mockFindOne.mockResolvedValue({
      credentials: [
        {
          externalHandle: 'acme',
          externalId: 'ext-1',
          externalName: 'Acme Co',
          id: 'cred-1',
          isConnected: true,
          label: 'Acme IG',
          platform: 'instagram',
        },
        {
          id: 'cred-2',
          isConnected: false,
          platform: 'tiktok',
        },
      ],
      id: 'brand-1',
      links: [],
      scope: AssetScope.BRAND,
    } as unknown as IBrand);

    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    expect(result.current.connectedPlatformsCount).toBe(1);
    expect(result.current.socialConnections).toHaveLength(1);
    expect(result.current.socialConnections[0]).toEqual(
      expect.objectContaining({
        credentialId: 'cred-1',
        handle: 'acme',
        platform: 'instagram',
      }),
    );
  });

  it('keeps a disconnected credential visible as Needs reconnect when it has an identity', async () => {
    mockFindOne.mockResolvedValue({
      credentials: [
        {
          externalHandle: 'lapsed',
          externalId: 'ext-2',
          id: 'cred-2',
          isConnected: false,
          platform: 'twitter',
        },
      ],
      id: 'brand-1',
      links: [],
      scope: AssetScope.BRAND,
    } as unknown as IBrand);

    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    // A lapsed connection is not deleted, so it stays visible — the accounts
    // table (and this hook's own compact-variant consumers) derive Needs
    // reconnect from `isConnected: false` here.
    expect(result.current.connectedPlatformsCount).toBe(0);
    expect(result.current.socialConnections).toHaveLength(1);
    expect(result.current.socialConnections[0]).toEqual(
      expect.objectContaining({
        credentialId: 'cred-2',
        externalId: 'ext-2',
        isConnected: false,
      }),
    );
  });

  it('hides a pending or abandoned OAuth credential with no identity and no connection', async () => {
    mockFindOne.mockResolvedValue({
      credentials: [
        {
          id: 'cred-3',
          isConnected: false,
          platform: 'instagram',
        },
      ],
      id: 'brand-1',
      links: [],
      scope: AssetScope.BRAND,
    } as unknown as IBrand);

    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    // Never connected and never assigned an identity — an orphaned OAuth
    // attempt, not an account. It stays out of the list entirely rather
    // than rendering as a broken row.
    expect(result.current.socialConnections).toHaveLength(0);
  });

  it('excludes a connected-but-unidentified credential from connectedPlatformsCount', async () => {
    // Regression: `connectedPlatformsCount` used to be a raw
    // `isConnected === true` tally, which counted this credential even
    // though it has no `externalId` — `getAccountConnectionStatus` reads it
    // as Needs reconnect, and the count must agree.
    mockFindOne.mockResolvedValue({
      credentials: [
        {
          externalHandle: 'acme',
          externalId: 'ext-1',
          id: 'cred-1',
          isConnected: true,
          platform: 'instagram',
        },
        {
          id: 'cred-2',
          isConnected: true,
          platform: 'tiktok',
        },
      ],
      id: 'brand-1',
      links: [],
      scope: AssetScope.BRAND,
    } as unknown as IBrand);

    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.brand).not.toBeNull();
    });

    expect(result.current.connectedPlatformsCount).toBe(1);
    expect(result.current.socialConnections).toHaveLength(2);
  });

  describe('brand id in the route', () => {
    const brandContext = {
      brands: [createBrand({ id: 'brand-1', slug: 'brand-1' })],
      refreshBrands: vi.fn(),
    };

    beforeEach(() => {
      vi.mocked(useBrand).mockReturnValue(
        brandContext as unknown as ReturnType<typeof useBrand>,
      );
      vi.mocked(useParams).mockReturnValue({
        brandSlug: 'brand-1',
        orgSlug: 'acme',
      });
    });

    afterEach(() => {
      vi.mocked(useBrand).mockReturnValue({
        brands: [],
        refreshBrands: mockRefreshBrands,
      } as unknown as ReturnType<typeof useBrand>);
      vi.mocked(useParams).mockReturnValue({
        orgSlug: 'acme',
        slug: 'brand-1',
      });
      vi.mocked(usePathname).mockReturnValue('/settings/brands/brand-1');
    });

    it('keeps a non-settings route that reads the brand where it is', async () => {
      vi.mocked(usePathname).mockReturnValue(
        '/acme/brand-1/publishing/overview',
      );

      const { result } = renderHook(() => useBrandDetail(), {
        wrapper: queryClientWrapper(),
      });

      await waitFor(() => {
        expect(result.current.brand).not.toBeNull();
      });

      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('still moves a settings route that names the brand by id to its slug', async () => {
      vi.mocked(useBrand).mockReturnValue({
        brands: [createBrand({ id: 'brand-1', slug: 'acme-labs' })],
        refreshBrands: vi.fn(),
      } as unknown as ReturnType<typeof useBrand>);
      vi.mocked(useParams).mockReturnValue({
        brandSlug: 'brand-1',
        orgSlug: 'acme',
      });
      vi.mocked(usePathname).mockReturnValue(
        '/acme/brand-1/settings/brand-kit',
      );

      renderHook(() => useBrandDetail(), { wrapper: queryClientWrapper() });

      await waitFor(() => {
        expect(mockReplace).toHaveBeenCalledWith(
          '/acme/acme-labs/settings/brand-kit',
        );
      });
    });
  });

  describe('a page with no organization or brand in its URL', () => {
    afterEach(() => {
      vi.mocked(useBrand).mockReturnValue({
        brands: [],
        refreshBrands: mockRefreshBrands,
      } as unknown as ReturnType<typeof useBrand>);
      vi.mocked(useParams).mockReturnValue({
        orgSlug: 'acme',
        slug: 'brand-1',
      });
      vi.mocked(usePathname).mockReturnValue('/settings/brands/brand-1');
    });

    function selectBrand(): void {
      const selectedBrand = createBrand({ id: 'brand-1', slug: 'brand-1' });
      vi.mocked(useBrand).mockReturnValue({
        brands: [selectedBrand],
        refreshBrands: vi.fn(),
        selectedBrand,
      } as unknown as ReturnType<typeof useBrand>);
    }

    it('reads the selected brand, so the Connectors modal opened over /settings/help has one', async () => {
      selectBrand();
      vi.mocked(useParams).mockReturnValue({});
      vi.mocked(usePathname).mockReturnValue('/settings/help');

      const { result } = renderHook(() => useBrandDetail(), {
        wrapper: queryClientWrapper(),
      });

      await waitFor(() => {
        expect(result.current.brand).not.toBeNull();
      });

      expect(result.current.hasBrandId).toBe(true);
      expect(mockFindOne).toHaveBeenCalledWith('brand-1');
    });

    it('stays brandless on an organization page that names no brand', () => {
      selectBrand();
      vi.mocked(useParams).mockReturnValue({ orgSlug: 'acme' });
      vi.mocked(usePathname).mockReturnValue('/acme/~/agent');

      const { result } = renderHook(() => useBrandDetail(), {
        wrapper: queryClientWrapper(),
      });

      expect(result.current.hasBrandId).toBe(false);
      expect(mockFindOne).not.toHaveBeenCalled();
    });
  });

  it('registers an asset-status websocket subscription', async () => {
    renderHook(() => useBrandDetail(), { wrapper: queryClientWrapper() });

    await waitFor(() => {
      expect(mockSubscribe).toHaveBeenCalledWith(
        'asset-status',
        expect.any(Function),
      );
    });

    const handler = mockSubscribe.mock.calls[0][1];

    // No pending asset — handler returns early without side effects
    expect(() => {
      handler({ assetId: 'asset-1', status: 'completed' });
    }).not.toThrow();
  });

  describe('generating spinners', () => {
    const latestStatusHandler = (): AssetStatusHandler => {
      const calls = mockSubscribe.mock.calls.filter(
        ([event]) => event === 'asset-status',
      );
      return calls[calls.length - 1][1];
    };

    const renderLoaded = async () => {
      const view = renderHook(() => useBrandDetail(), {
        wrapper: queryClientWrapper(),
      });
      await waitFor(() => {
        expect(view.result.current.brand).not.toBeNull();
      });
      return view;
    };

    it('starts the banner spinner when a banner generation is confirmed', async () => {
      const { result } = await renderLoaded();

      act(() => {
        result.current.handleGenerateBanner();
      });
      expect(result.current.isGeneratingBanner).toBe(false);

      act(() => {
        result.current.handleGenerateConfirm();
      });

      expect(result.current.isGeneratingBanner).toBe(true);
      expect(result.current.isGeneratingLogo).toBe(false);
      expect(result.current.generateModalType).toBeNull();
    });

    it('starts the logo spinner when a logo generation is confirmed', async () => {
      const { result } = await renderLoaded();

      act(() => {
        result.current.handleGenerateLogo();
      });
      act(() => {
        result.current.handleGenerateConfirm();
      });

      expect(result.current.isGeneratingLogo).toBe(true);
      expect(result.current.isGeneratingBanner).toBe(false);
    });

    it('stops only the matching spinner, and only on a final status', async () => {
      const { result } = await renderLoaded();
      act(() => {
        result.current.handleGenerateBanner();
      });
      act(() => {
        result.current.handleGenerateConfirm();
      });
      act(() => {
        result.current.handleGenerateLogo();
      });
      act(() => {
        result.current.handleGenerateConfirm();
      });
      expect(result.current.isGeneratingBanner).toBe(true);
      expect(result.current.isGeneratingLogo).toBe(true);

      act(() => {
        latestStatusHandler()({
          assetId: 'asset-1',
          metadata: { category: AssetCategory.BANNER, parentId: 'brand-1' },
          status: 'processing',
        });
      });
      expect(result.current.isGeneratingBanner).toBe(true);

      act(() => {
        latestStatusHandler()({
          assetId: 'asset-1',
          metadata: { category: AssetCategory.BANNER, parentId: 'brand-1' },
          status: 'completed',
        });
      });
      expect(result.current.isGeneratingBanner).toBe(false);
      expect(result.current.isGeneratingLogo).toBe(true);

      act(() => {
        latestStatusHandler()({
          assetId: 'asset-2',
          metadata: { category: AssetCategory.LOGO, parentId: 'brand-1' },
          status: 'failed',
        });
      });
      expect(result.current.isGeneratingLogo).toBe(false);
      expect(mockNotifyError).toHaveBeenCalledWith(
        'Logo generation failed. Your current logo was kept.',
      );
    });

    it('ignores assets that are neither a banner nor a logo', async () => {
      const { result } = await renderLoaded();
      act(() => {
        result.current.handleGenerateLogo();
      });
      act(() => {
        result.current.handleGenerateConfirm();
      });

      act(() => {
        latestStatusHandler()({
          assetId: 'asset-3',
          metadata: {
            category: AssetCategory.REFERENCE,
            parentId: 'brand-1',
          },
          status: 'failed',
        });
      });

      expect(result.current.isGeneratingLogo).toBe(true);
      expect(mockNotifyError).not.toHaveBeenCalled();
    });

    it('gives up on each spinner on its own three-minute deadline', async () => {
      const { result } = await renderLoaded();
      vi.useFakeTimers();
      try {
        act(() => {
          result.current.handleGenerateBanner();
        });
        act(() => {
          result.current.handleGenerateConfirm();
        });
        act(() => {
          vi.advanceTimersByTime(170 * 1000);
        });
        act(() => {
          result.current.handleGenerateLogo();
        });
        act(() => {
          result.current.handleGenerateConfirm();
        });
        expect(result.current.isGeneratingBanner).toBe(true);
        expect(result.current.isGeneratingLogo).toBe(true);

        act(() => {
          vi.advanceTimersByTime(10 * 1000);
        });
        expect(result.current.isGeneratingBanner).toBe(false);
        expect(result.current.isGeneratingLogo).toBe(true);

        act(() => {
          vi.advanceTimersByTime(170 * 1000);
        });
        expect(result.current.isGeneratingLogo).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('settles with no brand and no skeleton when the load fails', async () => {
    mockFindOne.mockRejectedValue(new Error('network'));

    const { result } = renderHook(() => useBrandDetail(), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.brand).toBeNull();
  });
});
