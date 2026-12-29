import { EMPTY_PAGE_TOTALS } from '@genfeedai/contracts/constants';
import type { AutoPaginationProps } from '@props/ui/navigation/pagination.props';
// @vitest-environment jsdom

import { PageScope, VoiceProvider } from '@genfeedai/contracts';
import type { IAsset, IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { Voice } from '@models/ingredients/voice.model';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockFilters = {
  provider: '',
  search: '',
  sort: '',
  status: [] as string[],
  type: '',
};
const mockQuery = {
  brand: undefined as string | undefined,
  sort: undefined as string | undefined,
  provider: undefined as string | undefined,
  search: undefined as string | undefined,
  status: undefined as string | string[] | undefined,
};
const serviceMocks = vi.hoisted(() => ({
  deleteClonedVoice: vi.fn(),
  canManageOrganization: vi.fn(() => true),
  shareImportedVoice: vi.fn(),
  unlinkImportedVoice: vi.fn(),
  loggerError: vi.fn(),
  notificationError: vi.fn(),
  notificationSuccess: vi.fn(),
  patchSettings: vi.fn(),
  refreshBrands: vi.fn(),
  refreshSettings: vi.fn(),
  updateAgentConfig: vi.fn(),
  useBrand: vi.fn(),
  useOrganization: vi.fn(),
}));
const mockUseVoiceCatalog = vi.fn();
const mockRegisterRefresh = vi.fn();
const mockOpenUpload = vi.fn();
const mockCloseUpload = vi.fn();
const mockRouterReplace = vi.fn();
const mockSearchParamsGet = vi.fn((_key: string): string | null => null);
const mockSearchParamsToString = vi.fn(() => '');

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => (pageId: string) =>
    `?settings=${encodeURIComponent(pageId)}`,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );

  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('@contexts/content/ingredients-context/ingredients-context', () => ({
  useIngredientsContext: vi.fn(() => ({
    filters: mockFilters,
    onRefresh: mockRegisterRefresh,
    query: mockQuery,
  })),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => serviceMocks.useBrand(),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => serviceMocks.useOrganization(),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('token'),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/demo/FUDNEWS${path}`,
    orgHref: (path: string) => `/demo/~${path}`,
  }),
}));

vi.mock('@/features/library/voices/hooks/use-voice-catalog', () => ({
  useVoiceCatalog: (...args: unknown[]) => mockUseVoiceCatalog(...args),
}));

vi.mock('@/features/ingredients/layout/ingredients-layout', () => ({
  default: ({ children, scope }: { children: ReactNode; scope: PageScope }) => (
    <div data-scope={scope} data-testid="ingredients-layout">
      {children}
    </div>
  ),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useUploadModal: vi.fn(() => ({
      closeUpload: mockCloseUpload,
      openUpload: mockOpenUpload,
    })),
  }),
);

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: serviceMocks.loggerError,
  },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: vi.fn(() => ({
      error: serviceMocks.notificationError,
      success: serviceMocks.notificationSuccess,
      warning: vi.fn(),
    })),
  },
}));

vi.mock('@services/ingredients/voice-clone.service', () => ({
  VoiceCloneService: {
    getInstance: () => ({
      deleteClonedVoice: serviceMocks.deleteClonedVoice,
    }),
  },
}));

vi.mock('@services/ingredients/voices.service', () => ({
  VoicesService: {
    getInstance: () => ({
      shareImportedVoice: serviceMocks.shareImportedVoice,
      unlinkImportedVoice: serviceMocks.unlinkImportedVoice,
    }),
  },
}));

vi.mock('@/features/settings/access/use-can-manage-organization', () => ({
  useCanManageOrganization: () => serviceMocks.canManageOrganization(),
}));

vi.mock('./elevenlabs-account-voices-dialog', () => ({
  default: ({ connectHref }: { connectHref: string }) => (
    <div data-connect-href={connectHref} data-testid="account-voices-dialog" />
  ),
}));

// Its connection read is covered by voice-create-callout.test.tsx.
vi.mock('./voice-create-callout', () => ({
  default: () => null,
}));

vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: {
    getInstance: () => ({
      patchSettings: serviceMocks.patchSettings,
    }),
  },
}));

vi.mock('@services/social/brands.service', () => ({
  BrandsService: {
    getInstance: () => ({
      updateAgentConfig: serviceMocks.updateAgentConfig,
    }),
  },
}));

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: vi.fn(() => '/library/voices'),
  useRouter: vi.fn(() => ({
    replace: mockRouterReplace,
  })),
  useSearchParams: vi.fn(() => ({
    get: mockSearchParamsGet,
    toString: mockSearchParamsToString,
  })),
}));

vi.mock('@ui/media-player/MediaPlayer', () => ({
  default: ({ label }: { label: string }) => (
    <div data-testid="audio-preview-player">{label}</div>
  ),
}));

vi.mock('@ui/card/Card', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('@ui/primitives/badge', () => ({
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({ totalLabel, totals }: AutoPaginationProps) => (
    <div data-testid="auto-pagination">
      {totals?.totalDocs} {totalLabel} / {totals?.totalPages} pages
    </div>
  ),
}));

vi.mock('@ui/primitives/input', () => ({
  Input: ({
    onChange,
    value,
    ...props
  }: {
    onChange?: (event: { target: { value: string; files?: File[] } }) => void;
    value?: string;
  }) => (
    <input
      {...props}
      onChange={(event) =>
        onChange?.({
          target: {
            files: event.currentTarget.files
              ? Array.from(event.currentTarget.files)
              : undefined,
            value: event.currentTarget.value,
          },
        })
      }
      value={value}
    />
  ),
}));

vi.mock('@ui/primitives/radio-group', () => ({
  RadioGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  RadioGroupItem: ({ value }: { value: string }) => (
    <input readOnly type="radio" value={value} />
  ),
}));

import LibraryVoicesPage from './library-voices-page';

function createVoice(overrides: Partial<Voice> = {}): Voice {
  return {
    externalVoiceCatalogId: 'voice-catalog-1',
    externalVoiceId: 'voice-ext-1',
    id: 'voice-1',
    isCloned: false,
    isDefaultSelectable: true,
    metadataLabel: 'Rachel',
    provider: 'elevenlabs',
    sampleAudioUrl: 'https://example.test/rachel.mp3',
    voiceSource: 'catalog',
    ...overrides,
  } as Voice;
}

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useIsAppAvailable: () => true,
  useIsHrefAvailable: () => () => true,
}));

describe('LibraryVoicesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serviceMocks.canManageOrganization.mockReturnValue(true);
    mockFilters.provider = '';
    mockFilters.search = '';
    mockFilters.sort = '';
    mockFilters.status = [];
    mockFilters.type = '';
    mockQuery.brand = undefined;
    mockQuery.sort = undefined;
    mockQuery.provider = undefined;
    mockQuery.search = undefined;
    mockQuery.status = undefined;
    mockSearchParamsGet.mockReturnValue(null);
    mockSearchParamsToString.mockReturnValue('');
    serviceMocks.refreshBrands.mockResolvedValue(undefined);
    serviceMocks.refreshSettings.mockResolvedValue(undefined);
    serviceMocks.deleteClonedVoice.mockResolvedValue(undefined);
    serviceMocks.patchSettings.mockResolvedValue({});
    serviceMocks.updateAgentConfig.mockResolvedValue({});
    serviceMocks.useBrand.mockReturnValue({
      brandId: 'brand-123',
      organizationId: 'org-123',
      refreshBrands: serviceMocks.refreshBrands,
      selectedBrand: {
        agentConfig: {},
        label: 'Brand A',
      },
    });
    serviceMocks.useOrganization.mockReturnValue({
      refresh: serviceMocks.refreshSettings,
      settings: {},
    });
  });

  it('renders the row loading state while voices are loading', () => {
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: true,
      refresh: vi.fn(),
      voices: [],
    });

    render(<LibraryVoicesPage />);

    expect(screen.getByTestId('ingredients-layout')).toBeInTheDocument();
    expect(screen.getByTestId('voice-row-skeleton')).toBeInTheDocument();
  });

  it('uses organization scope when the shared org route requests it', () => {
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: true,
      refresh: vi.fn(),
      voices: [],
    });

    mockQuery.brand = 'brand-2';
    mockQuery.sort = 'createdAt: 1';
    render(<LibraryVoicesPage scope={PageScope.ORGANIZATION} />);
    expect(mockUseVoiceCatalog).toHaveBeenLastCalledWith(
      expect.objectContaining({ brandId: 'brand-2', sort: 'createdAt: 1' }),
    );

    expect(screen.getByTestId('ingredients-layout')).toHaveAttribute(
      'data-scope',
      PageScope.ORGANIZATION,
    );
  });

  it('renders the row list when voices are available', () => {
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh: vi.fn(),
      voices: [createVoice()],
    });

    render(<LibraryVoicesPage />);

    expect(screen.getByTestId('voice-catalog-list')).toBeInTheDocument();
    // The header already counts the voices.
    expect(screen.queryByText('1 voice on this page')).not.toBeInTheDocument();
    expect(screen.getAllByText('Rachel').length).toBeGreaterThan(0);
  });

  it('renders the empty state when no voices are available', () => {
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh: vi.fn(),
      voices: [],
    });

    render(<LibraryVoicesPage />);

    expect(screen.getByText('No voices available yet')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Generate a voice with Agent or clone one from an uploaded or recorded sample.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Generate Voice' }),
    ).toHaveAttribute('href', '/demo/FUDNEWS/agent/new');
    expect(
      screen.getByRole('button', { name: 'Clone Voice' }),
    ).toBeInTheDocument();
  });

  it('renders a recoverable query error and retries without showing an empty state', () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      error: 'Voices could not be loaded.',
      isLoading: false,
      refresh,
      voices: [],
    });

    render(<LibraryVoicesPage />);

    expect(screen.getByText('Voices could not be loaded.')).toBeInTheDocument();
    expect(
      screen.queryByText('No voices available yet'),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(refresh).toHaveBeenCalledOnce();
  });

  it('clears active filters from the current route query', () => {
    mockFilters.provider = 'elevenlabs';
    mockFilters.search = 'rachel';
    mockFilters.sort = 'recent';
    mockFilters.status = ['generated'];
    mockFilters.type = 'voices';
    mockSearchParamsToString.mockReturnValue(
      'brand=brand-1&provider=elevenlabs&search=rachel&sort=recent&status=generated&type=voices&page=3&keep=1',
    );
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh: vi.fn(),
      voices: [],
    });

    render(<LibraryVoicesPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Clear Filters' }));

    expect(mockRouterReplace).toHaveBeenCalledWith('/library/voices?keep=1', {
      scroll: false,
    });
  });

  it('opens the clone upload modal from the empty state', () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh,
      voices: [],
    });

    render(<LibraryVoicesPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Clone Voice' }));

    expect(mockOpenUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'voice',
        isMultiple: false,
        maxFiles: 1,
        onComplete: expect.any(Function),
      }),
    );

    const uploadOptions = mockOpenUpload.mock.calls[0]?.[0] as {
      onComplete: (ingredients: (IAsset | IIngredient)[]) => void;
    };
    uploadOptions.onComplete([]);

    expect(mockCloseUpload).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it('ignores a manually supplied organization facet on a brand page', () => {
    mockQuery.brand = 'other-brand';
    mockQuery.sort = 'createdAt: -1';
    render(<LibraryVoicesPage scope={PageScope.BRAND} />);
    expect(mockUseVoiceCatalog).toHaveBeenLastCalledWith(
      expect.objectContaining({ brandId: undefined, sort: 'createdAt: -1' }),
    );
  });
  it('maps route query filters to the voice catalog request and registers refresh', async () => {
    const refresh = vi.fn().mockRejectedValueOnce(new Error('refresh failed'));
    mockQuery.provider = 'elevenlabs';
    mockQuery.search = 'rachel';
    mockQuery.status = ['ready', 'pending'];
    mockSearchParamsGet.mockImplementation((key: string) =>
      key === 'page' ? '2' : null,
    );
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh,
      voices: [createVoice()],
    });

    render(<LibraryVoicesPage />);

    expect(mockUseVoiceCatalog).toHaveBeenCalledWith(
      expect.objectContaining({
        isActive: true,
        isPaginated: true,
        limit: 12,
        page: 2,
        providers: [VoiceProvider.ELEVENLABS],
        search: 'rachel',
        status: ['ready', 'pending'],
      }),
    );
    expect(mockRegisterRefresh).toHaveBeenCalledWith(expect.any(Function));

    const refreshCallback = mockRegisterRefresh.mock
      .calls[0]?.[0] as () => void;
    refreshCallback();

    await waitFor(() => {
      expect(serviceMocks.loggerError).toHaveBeenCalledWith(
        'Failed to refresh voices',
        expect.any(Error),
      );
    });
  });

  it('saves organization and brand default voices', async () => {
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh: vi.fn(),
      voices: [createVoice()],
    });

    render(<LibraryVoicesPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Set Org Default' }));
    await waitFor(() => {
      expect(serviceMocks.patchSettings).toHaveBeenCalledWith(
        'org-123',
        expect.objectContaining({
          defaultVoiceId: 'voice-1',
          defaultVoiceProvider: 'elevenlabs',
          defaultVoiceRef: expect.objectContaining({
            externalVoiceId: 'voice-ext-1',
            provider: 'elevenlabs',
            source: 'catalog',
          }),
        }),
      );
      expect(serviceMocks.refreshSettings).toHaveBeenCalled();
      expect(serviceMocks.notificationSuccess).toHaveBeenCalledWith(
        'Organization default voice updated',
      );
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Set Brand A Default' }),
    );
    await waitFor(() => {
      expect(serviceMocks.updateAgentConfig).toHaveBeenCalledWith(
        'brand-123',
        expect.objectContaining({
          defaultVoiceId: 'voice-1',
          defaultVoiceRef: expect.objectContaining({
            externalVoiceId: 'voice-ext-1',
            source: 'catalog',
          }),
        }),
      );
      expect(serviceMocks.refreshBrands).toHaveBeenCalled();
      expect(serviceMocks.notificationSuccess).toHaveBeenCalledWith(
        'Brand default voice updated',
      );
    });
  });

  it('deletes cloned voices and clears matching defaults', async () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    const clonedVoice = createVoice({
      externalVoiceId: undefined,
      id: 'voice-cloned-1',
      isCloned: true,
      metadataLabel: 'Clone One',
      provider: 'genfeed-ai',
      voiceSource: 'cloned',
    });
    serviceMocks.useOrganization.mockReturnValue({
      refresh: serviceMocks.refreshSettings,
      settings: {
        defaultVoiceId: 'voice-cloned-1',
        defaultVoiceRef: {
          internalVoiceId: 'voice-cloned-1',
          source: 'cloned',
        },
      },
    });
    serviceMocks.useBrand.mockReturnValue({
      brandId: 'brand-123',
      organizationId: 'org-123',
      refreshBrands: serviceMocks.refreshBrands,
      selectedBrand: {
        agentConfig: {
          defaultVoiceId: 'voice-cloned-1',
          defaultVoiceRef: {
            internalVoiceId: 'voice-cloned-1',
            source: 'cloned',
          },
        },
        label: 'Brand A',
      },
    });
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh,
      voices: [clonedVoice],
    });

    render(<LibraryVoicesPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Clone One' }));

    await waitFor(() => {
      expect(serviceMocks.deleteClonedVoice).toHaveBeenCalledWith(
        'voice-cloned-1',
      );
      expect(serviceMocks.patchSettings).toHaveBeenCalledWith(
        'org-123',
        expect.objectContaining({
          defaultVoiceId: null,
          defaultVoiceProvider: null,
          defaultVoiceRef: null,
        }),
      );
      expect(serviceMocks.updateAgentConfig).toHaveBeenCalledWith(
        'brand-123',
        expect.objectContaining({
          defaultVoiceId: null,
          defaultVoiceRef: null,
        }),
      );
      expect(serviceMocks.notificationSuccess).toHaveBeenCalledWith(
        'Voice deleted',
      );
      expect(refresh).toHaveBeenCalled();
    });
  });

  it('reports unavailable context and service failures', async () => {
    serviceMocks.useBrand.mockReturnValue({
      brandId: null,
      organizationId: null,
      refreshBrands: serviceMocks.refreshBrands,
      selectedBrand: {
        agentConfig: {},
        label: 'Brand A',
      },
    });
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh: vi.fn(),
      voices: [createVoice()],
    });
    const { rerender } = render(<LibraryVoicesPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Set Org Default' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Set Brand A Default' }),
    );
    expect(serviceMocks.notificationError).toHaveBeenCalledWith(
      'Organization context is unavailable',
    );
    expect(serviceMocks.notificationError).toHaveBeenCalledWith(
      'Brand context is unavailable',
    );

    serviceMocks.useBrand.mockReturnValue({
      brandId: 'brand-123',
      organizationId: 'org-123',
      refreshBrands: serviceMocks.refreshBrands,
      selectedBrand: {
        agentConfig: {},
        label: 'Brand A',
      },
    });
    serviceMocks.patchSettings.mockRejectedValueOnce(new Error('org failed'));
    serviceMocks.updateAgentConfig.mockRejectedValueOnce(
      new Error('brand failed'),
    );
    rerender(<LibraryVoicesPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Set Org Default' }));
    await waitFor(() => {
      expect(serviceMocks.loggerError).toHaveBeenCalledWith(
        'Failed to save organization default voice',
        expect.any(Error),
      );
      expect(serviceMocks.notificationError).toHaveBeenCalledWith(
        'Failed to save organization default voice',
      );
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Set Brand A Default' }),
    );
    await waitFor(() => {
      expect(serviceMocks.loggerError).toHaveBeenCalledWith(
        'Failed to save brand default voice',
        expect.any(Error),
      );
      expect(serviceMocks.notificationError).toHaveBeenCalledWith(
        'Failed to save brand default voice',
      );
    });

    serviceMocks.deleteClonedVoice.mockRejectedValueOnce(
      new Error('delete failed'),
    );
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh: vi.fn(),
      voices: [
        createVoice({
          id: 'voice-cloned-1',
          isCloned: true,
          metadataLabel: 'Clone One',
          voiceSource: 'cloned',
        }),
      ],
    });
    rerender(<LibraryVoicesPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Clone One' }));
    await waitFor(() => {
      expect(serviceMocks.loggerError).toHaveBeenCalledWith(
        'Failed to delete voice',
        expect.any(Error),
      );
      expect(serviceMocks.notificationError).toHaveBeenCalledWith(
        'Failed to delete voice',
      );
    });
  });

  it('unlinks an imported account voice without deleting it from ElevenLabs', async () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    serviceMocks.unlinkImportedVoice.mockResolvedValue(undefined);
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh,
      voices: [
        createVoice({
          externalVoiceCatalogId: undefined,
          externalVoiceId: 'account-voice-1',
          id: 'voice-imported-1',
          metadataLabel: 'Account Voice',
          voiceSource: 'imported',
        }),
      ],
    });

    render(<LibraryVoicesPage />);

    expect(screen.getByText('Imported')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete Account Voice' }),
    );

    await waitFor(() => {
      expect(serviceMocks.unlinkImportedVoice).toHaveBeenCalledWith(
        'voice-imported-1',
      );
      expect(refresh).toHaveBeenCalled();
    });
    expect(serviceMocks.deleteClonedVoice).not.toHaveBeenCalled();
  });

  describe('sharing an imported voice', () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    const renderVoice = (overrides: Partial<Voice>) => {
      mockUseVoiceCatalog.mockReturnValue({
        pageTotals: EMPTY_PAGE_TOTALS,
        isLoading: false,
        refresh,
        voices: [createVoice({ voiceSource: 'imported', ...overrides })],
      });
      render(<LibraryVoicesPage />);
    };
    const shareButton = () =>
      screen.queryByRole('button', { name: 'Share with every brand' });

    it('shares it and reads the list again', async () => {
      serviceMocks.shareImportedVoice.mockResolvedValue({});
      renderVoice({ brandId: 'brand-123' });

      fireEvent.click(shareButton() as HTMLElement);

      await waitFor(() =>
        expect(serviceMocks.notificationSuccess).toHaveBeenCalledWith(
          'Rachel is now available to every brand.',
        ),
      );
      expect(serviceMocks.shareImportedVoice).toHaveBeenCalledWith('voice-1');
      await waitFor(() => expect(refresh).toHaveBeenCalled());
    });

    it('says so when it fails', async () => {
      serviceMocks.shareImportedVoice.mockRejectedValue(new Error('down'));
      renderVoice({ brandId: 'brand-123' });

      fireEvent.click(shareButton() as HTMLElement);

      await waitFor(() =>
        expect(serviceMocks.notificationError).toHaveBeenCalledWith(
          'This voice could not be shared.',
        ),
      );
    });

    it('marks a shared voice, which only an owner or admin can delete', () => {
      serviceMocks.canManageOrganization.mockReturnValue(false);
      renderVoice({ brandId: undefined });

      expect(screen.getByText('All brands')).toBeInTheDocument();
      expect(shareButton()).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Delete Rachel' }),
      ).toBeNull();
    });

    it.each([
      ['a member', false, 'imported' as const],
      ['a voice that was not imported', true, 'cloned' as const],
    ])('is not offered for %s', (_case, canManage, voiceSource) => {
      serviceMocks.canManageOrganization.mockReturnValue(canManage);
      renderVoice({ brandId: 'brand-123', voiceSource });

      expect(shareButton()).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Delete Rachel' }),
      ).toBeInTheDocument();
    });
  });

  it('opens the ElevenLabs account import with the Integrations link', () => {
    mockUseVoiceCatalog.mockReturnValue({
      pageTotals: EMPTY_PAGE_TOTALS,
      isLoading: false,
      refresh: vi.fn(),
      voices: [createVoice()],
    });

    render(<LibraryVoicesPage />);

    expect(
      screen.queryByTestId('account-voices-dialog'),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Import from ElevenLabs' }),
    );

    expect(screen.getByTestId('account-voices-dialog')).toHaveAttribute(
      'data-connect-href',
      '?settings=organization%2Fintegrations',
    );
  });
  it('renders the server total rather than the number of voices on this page', () => {
    mockUseVoiceCatalog.mockReturnValue({
      voices: [],
      error: null,
      isLoading: false,
      refresh: vi.fn(),
      pageTotals: { totalDocs: 61, totalPages: 5 },
    });
    render(<LibraryVoicesPage />);
    expect(screen.getByTestId('auto-pagination')).toHaveTextContent(
      '61 voices / 5 pages',
    );
  });

  it('counts a single voice in the singular', () => {
    mockUseVoiceCatalog.mockReturnValue({
      voices: [],
      error: null,
      isLoading: false,
      refresh: vi.fn(),
      pageTotals: { totalDocs: 1, totalPages: 1 },
    });
    render(<LibraryVoicesPage />);

    expect(screen.getByTestId('auto-pagination')).toHaveTextContent(
      '1 voice / 1 pages',
    );
  });
});
