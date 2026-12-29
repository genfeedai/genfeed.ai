import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  IngredientStatus,
  PageScope,
  VoiceProvider,
} from '@genfeedai/contracts';
import type { DefaultVoiceRef } from '@helpers/voice/default-voice-ref.helper';
import type { Voice } from '@models/ingredients/voice.model';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LibraryVoicesPage from './library-voices-page';

interface DefaultVoice {
  defaultVoiceId?: string | null;
  defaultVoiceProvider?: string | null;
  defaultVoiceRef?: DefaultVoiceRef | null;
}

interface VoicesQuery {
  brandId?: string;
  limit: number;
  page: number;
  providers?: string[];
  search?: string;
  sort?: string;
  status: string[];
}

interface Upload {
  category: string;
  isMultiple: boolean;
  maxFiles: number;
  onComplete: () => void;
}

const VOICES_PAGE = '/demo/brand-a/library/voices';

/** What the page shows around the list, and the organization's stored data. */
const world = vi.hoisted(() => ({
  brandId: 'brand-a' as string | null,
  /** Return an error to have the API refuse an operation. */
  failures: {} as Record<string, Error | undefined>,
  isManager: true,
  listeners: new Set<() => void>(),
  messages: [] as Array<[kind: string, text: string]>,
  organizationId: 'org-1' as string | null,
  refreshFromShell: null as (() => void) | null,
  /** Defaults as the page last read them. */
  shown: { brand: {} as object, organization: {} as object },
  stored: {
    brands: {} as Record<string, object>,
    /** Voices held by the connected ElevenLabs account. */
    elevenLabs: [] as string[],
    organizations: {} as Record<string, object>,
    voices: [] as object[],
  },
  upload: null as object | null,
}));

const api = vi.hoisted(() => {
  const perform = async (operation: string) => {
    const failure = world.failures[operation];
    if (failure) throw failure;
  };
  const voices = () => world.stored.voices as Voice[];
  const remove = (id: string) => {
    world.stored.voices = voices().filter((voice) => voice.id !== id);
  };
  const emit = () => {
    for (const listener of world.listeners) listener();
  };
  return {
    brands: {
      updateAgentConfig: async (id: string, changes: object) => {
        await perform('saveBrand');
        world.stored.brands[id] = {
          ...world.stored.brands[id],
          ...changes,
        };
      },
    },
    clones: {
      deleteClonedVoice: async (id: string) => {
        await perform('delete');
        const voice = voices().find((candidate) => candidate.id === id);
        // Deleting a clone also deletes it from the account that owns it.
        world.stored.elevenLabs = world.stored.elevenLabs.filter(
          (externalId) => externalId !== voice?.externalVoiceId,
        );
        remove(id);
      },
    },
    organizations: {
      patchSettings: async (id: string, changes: object) => {
        await perform('saveOrganization');
        world.stored.organizations[id] = {
          ...world.stored.organizations[id],
          ...changes,
        };
      },
    },
    refreshBrands: async () => {
      world.shown = {
        ...world.shown,
        brand: { ...world.stored.brands['brand-a'] },
      };
      emit();
    },
    refreshSettings: async () => {
      world.shown = {
        ...world.shown,
        organization: { ...world.stored.organizations['org-1'] },
      };
      emit();
    },
    voices: {
      findAllPage: async (query: VoicesQuery) => {
        await perform('list');
        const matches = voices()
          .filter(
            (voice) =>
              (!query.brandId || voice.brandId === query.brandId) &&
              (!query.providers ||
                query.providers.includes(String(voice.provider))) &&
              (!query.search ||
                voice.metadataLabel
                  ?.toLowerCase()
                  .includes(query.search.toLowerCase())) &&
              query.status.includes(String(voice.status)),
          )
          .sort((a, b) => {
            const age = String(a.createdAt).localeCompare(String(b.createdAt));
            return query.sort === 'createdAt: 1' ? age : -age;
          });
        const start = (query.page - 1) * query.limit;
        return {
          items: matches.slice(start, start + query.limit),
          total: matches.length,
          totalPages: Math.ceil(matches.length / query.limit),
        };
      },
      shareImportedVoice: async (id: string) => {
        await perform('share');
        world.stored.voices = voices().map((voice) =>
          voice.id === id ? { ...voice, brandId: undefined } : voice,
        );
      },
      unlinkImportedVoice: async (id: string) => {
        await perform('delete');
        remove(id);
      },
    },
  };
});

function useShownDefaults() {
  return useSyncExternalStore(
    (listener) => {
      world.listeners.add(listener);
      return () => world.listeners.delete(listener);
    },
    () => world.shown,
  );
}

vi.mock('next/navigation', () => import('@app-tests/url-navigation.fake'));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

// The Library layout keeps its filters in the address.
vi.mock(
  '@contexts/content/ingredients-context/ingredients-context',
  async () => {
    const { useSearchParams } = await import('@app-tests/url-navigation.fake');
    const onRefresh = (refresh: () => void) => {
      world.refreshFromShell = refresh;
    };
    return {
      useIngredientsContext: () => {
        const params = useSearchParams();
        const read = (key: string) => params.get(key) ?? '';
        const filters = {
          brand: read('brand'),
          provider: read('provider'),
          search: read('search'),
          sort: read('sort'),
          status: params.getAll('status'),
          type: read('type'),
        };
        return { filters, onRefresh, query: filters };
      },
    };
  },
);

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: world.brandId,
    isReady: true,
    organizationId: world.organizationId,
    refreshBrands: api.refreshBrands,
    selectedBrand: { agentConfig: useShownDefaults().brand, label: 'Brand A' },
  }),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({
    refresh: api.refreshSettings,
    settings: useShownDefaults().organization,
  }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/demo/brand-a${path}`,
    orgHref: (path: string) => `/demo/~${path}`,
  }),
}));

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => (pageId: string) =>
    `?settings=${encodeURIComponent(pageId)}`,
}));

vi.mock('@/features/ingredients/layout/ingredients-layout', () => ({
  default: ({ children, scope }: { children: ReactNode; scope: PageScope }) => (
    <section aria-label={`Library of the ${scope}`}>{children}</section>
  ),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useUploadModal: () => ({
      closeUpload: () => {
        world.upload = null;
      },
      openUpload: (upload: object) => {
        world.upload = upload;
      },
    }),
  }),
);

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (text: string) => world.messages.push(['error', text]),
      success: (text: string) => world.messages.push(['success', text]),
    }),
  },
}));

vi.mock('@services/ingredients/voice-clone.service', () => ({
  VoiceCloneService: { getInstance: () => api.clones },
}));
vi.mock('@services/ingredients/voices.service', () => ({
  VoicesService: { getInstance: () => api.voices },
}));
vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: { getInstance: () => api.organizations },
}));
vi.mock('@services/social/brands.service', () => ({
  BrandsService: { getInstance: () => api.brands },
}));

vi.mock('@/features/settings/access/use-can-manage-organization', () => ({
  useCanManageOrganization: () => world.isManager,
}));

vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useIsAppAvailable: () => true,
}));

// Covered by elevenlabs-account-voices-dialog.test.tsx.
vi.mock('./elevenlabs-account-voices-dialog', () => ({
  default: ({ connectHref }: { connectHref: string }) => (
    <a href={connectHref}>Connect ElevenLabs</a>
  ),
}));
// Its connection read is covered by voice-create-callout.test.tsx.
vi.mock('./voice-create-callout', () => ({ default: () => null }));
// jsdom plays no audio.
vi.mock('@ui/media-player/MediaPlayer', () => ({ default: () => null }));

function store(...voices: Array<Partial<Voice>>) {
  world.stored.voices = voices.map((voice, index) => ({
    brandId: 'brand-a',
    createdAt: `2026-10-${String(28 - index).padStart(2, '0')}`,
    externalVoiceId: `external-${index + 1}`,
    id: `voice-${index + 1}`,
    isCloned: false,
    isDefaultSelectable: true,
    metadataLabel: 'Rachel',
    provider: VoiceProvider.ELEVENLABS,
    status: IngredientStatus.UPLOADED,
    voiceSource: 'catalog',
    ...voice,
  }));
}

const CATALOG_VOICE = { externalVoiceCatalogId: 'catalog-1' };
const IMPORTED = { voiceSource: 'imported' } as const;
const CLONE = {
  id: 'clone-1',
  isCloned: true,
  metadataLabel: 'Clone One',
  voiceSource: 'cloned',
} as const;

const button = (name: string | RegExp) => screen.findByRole('button', { name });
/** The voices on screen, in order, by the name of their row. */
const listed = () =>
  (world.stored.voices as Voice[])
    .map(({ metadataLabel }) => metadataLabel ?? '')
    .map((name) => ({ name, row: screen.queryAllByText(name)[0] }))
    .filter(({ row }) => row)
    .sort((a, b) =>
      a.row.compareDocumentPosition(b.row) & Node.DOCUMENT_POSITION_FOLLOWING
        ? -1
        : 1,
    )
    .map(({ name }) => name);
const organizationDefault = () =>
  world.stored.organizations['org-1'] as DefaultVoice | undefined;
const brandDefault = () =>
  world.stored.brands['brand-a'] as DefaultVoice | undefined;

function openPage(
  search = '',
  scope?: PageScope.BRAND | PageScope.ORGANIZATION,
) {
  const isOrganization = scope === PageScope.ORGANIZATION;
  window.history.replaceState(
    null,
    '',
    `${isOrganization ? '/demo/~/library/voices' : VOICES_PAGE}${search}`,
  );
  const user = userEvent.setup();
  const view = render(<LibraryVoicesPage scope={scope} />, {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });
  return { ...view, user };
}

describe('LibraryVoicesPage', () => {
  beforeEach(() => {
    Object.assign(world, {
      brandId: 'brand-a',
      failures: {},
      isManager: true,
      messages: [],
      organizationId: 'org-1',
      refreshFromShell: null,
      shown: { brand: {}, organization: {} },
      stored: { brands: {}, elevenLabs: [], organizations: {}, voices: [] },
      upload: null,
    });
  });

  describe('the list', () => {
    it('shows placeholders until the voices arrive', async () => {
      store({});
      openPage();
      expect(screen.getByTestId('voice-row-skeleton')).toBeInTheDocument();

      expect(await screen.findByTestId('voice-catalog-list')).toBeVisible();
      expect(screen.queryByTestId('voice-row-skeleton')).toBeNull();
      expect(listed()).toEqual(['Rachel']);
    });

    it('offers to generate or clone a voice when there is none', async () => {
      openPage();

      expect(await screen.findByText('No voices available yet')).toBeVisible();
      expect(
        screen.getByRole('link', { name: 'Generate Voice' }),
      ).toHaveAttribute('href', '/demo/brand-a/agent/new');
      expect(await button('Clone Voice')).toBeVisible();
    });

    it('says when the voices could not be loaded, and loads them on Retry', async () => {
      store({});
      world.failures.list = new Error('down');
      const { user } = openPage();

      expect(
        await screen.findByText('Voices could not be loaded.'),
      ).toBeVisible();
      expect(screen.queryByText('No voices available yet')).toBeNull();

      world.failures = {};
      await user.click(await button('Retry'));
      await waitFor(() => expect(listed()).toEqual(['Rachel']));
      expect(screen.queryByText('Voices could not be loaded.')).toBeNull();
    });

    it('shows twelve voices a page and counts them all', async () => {
      store(
        ...Array.from({ length: 61 }, (_, index) => ({
          createdAt: String(200 - index),
          metadataLabel: `Voice no. ${index + 1}.`,
        })),
      );
      const { container } = openPage('?page=6');

      await waitFor(() => expect(listed()).toEqual(['Voice no. 61.']));
      expect(container).toHaveTextContent(/61 voices/);
    });

    it('counts a single voice in the singular', async () => {
      store({});
      const { container } = openPage();
      await screen.findByTestId('voice-catalog-list');

      expect(container).toHaveTextContent(/1 voice(?!s)/);
    });

    it('reads the list again when the shell asks for it', async () => {
      store({});
      openPage();
      await screen.findByTestId('voice-catalog-list');

      store({}, { metadataLabel: 'Domi' });
      act(() => world.refreshFromShell?.());

      await waitFor(() => expect(listed()).toEqual(['Rachel', 'Domi']));
    });
  });

  describe('the filters in the address', () => {
    const roster = () =>
      store(
        { metadataLabel: 'Rachel' },
        { brandId: 'brand-b', metadataLabel: 'Rachel of B' },
        { metadataLabel: 'Rachel at HeyGen', provider: VoiceProvider.HEYGEN },
        { metadataLabel: 'Failed Rachel', status: IngredientStatus.FAILED },
        { metadataLabel: 'Domi' },
      );

    it.each([
      ['?provider=heygen', ['Rachel at HeyGen']],
      ['?search=domi', ['Domi']],
      ['?status=failed', ['Failed Rachel']],
      [
        '?sort=createdAt:%201',
        ['Domi', 'Failed Rachel', 'Rachel at HeyGen', 'Rachel of B', 'Rachel'],
      ],
    ])('%s shows only what it asks for', async (search, names) => {
      roster();
      openPage(
        search.replace('failed', encodeURIComponent(IngredientStatus.FAILED)),
      );

      await waitFor(() => expect(listed()).toEqual(names));
    });

    it('narrows to a brand on the organization page only', async () => {
      roster();
      const { unmount } = openPage('?brand=brand-b', PageScope.ORGANIZATION);
      expect(
        screen.getByRole('region', {
          name: `Library of the ${PageScope.ORGANIZATION}`,
        }),
      ).toBeInTheDocument();
      await waitFor(() => expect(listed()).toEqual(['Rachel of B']));
      unmount();

      openPage('?brand=brand-b');
      await waitFor(() => expect(listed()).toHaveLength(5));
    });

    it('clears every filter and keeps the rest of the address', async () => {
      roster();
      const { user } = openPage(
        '?brand=brand-1&provider=elevenlabs&search=nobody&sort=recent&status=generated&type=voices&page=3&keep=1',
      );
      expect(
        await screen.findByText('No voices match the current filters'),
      ).toBeVisible();

      await user.click(await button('Clear Filters'));

      await waitFor(() => expect(listed()).toHaveLength(5));
      expect(window.location.pathname + window.location.search).toBe(
        `${VOICES_PAGE}?keep=1`,
      );
    });
  });

  it('shows a cloned voice once its sample was uploaded', async () => {
    const { user } = openPage();

    await user.click(await button('Clone Voice'));
    const upload = world.upload as Upload;
    expect(upload).toMatchObject({
      category: 'voice',
      isMultiple: false,
      maxFiles: 1,
    });

    store(CLONE);
    act(() => upload.onComplete());
    await waitFor(() => expect(listed()).toEqual(['Clone One']));
    expect(world.upload).toBeNull();
  });

  it('opens the ElevenLabs account import with the Integrations link', async () => {
    const { user } = openPage();
    expect(screen.queryByText('Connect ElevenLabs')).toBeNull();

    await user.click(await button('Import from ElevenLabs'));

    expect(
      screen.getByRole('link', { name: 'Connect ElevenLabs' }),
    ).toHaveAttribute('href', '?settings=organization%2Fintegrations');
  });

  describe('default voices', () => {
    it('makes a voice the default of the organization, then of the brand', async () => {
      store(CATALOG_VOICE);
      const { user } = openPage();
      const reference = {
        externalVoiceId: 'external-1',
        provider: VoiceProvider.ELEVENLABS,
        source: 'catalog',
      };

      await user.click(await button('Set Org Default'));
      expect(await button('Organization Default')).toBeVisible();
      expect(organizationDefault()).toMatchObject({
        defaultVoiceId: 'voice-1',
        defaultVoiceProvider: VoiceProvider.ELEVENLABS,
        defaultVoiceRef: reference,
      });
      expect(brandDefault()).toBeUndefined();

      await user.click(await button('Set Brand A Default'));
      expect(await button('Brand A Default')).toBeVisible();
      expect(brandDefault()).toMatchObject({
        defaultVoiceId: 'voice-1',
        defaultVoiceRef: reference,
      });
      expect(world.messages).toEqual([
        ['success', 'Organization default voice updated'],
        ['success', 'Brand default voice updated'],
      ]);
    });

    it.each([
      [
        'Set Org Default',
        'saveOrganization',
        'Failed to save organization default voice',
      ],
      [
        'Set Brand A Default',
        'saveBrand',
        'Failed to save brand default voice',
      ],
    ])('%s says so when it fails', async (name, operation, message) => {
      store(CATALOG_VOICE);
      world.failures[operation] = new Error('down');
      const { user } = openPage();

      await user.click(await button(name));

      await waitFor(() => expect(world.messages).toEqual([['error', message]]));
      expect(await button(name)).toBeEnabled();
    });

    it('says which context is missing and saves nothing', async () => {
      store(CATALOG_VOICE);
      world.brandId = null;
      world.organizationId = null;
      const { user } = openPage();

      await user.click(await button('Set Org Default'));
      await user.click(await button('Set Brand A Default'));

      expect(world.messages).toEqual([
        ['error', 'Organization context is unavailable'],
        ['error', 'Brand context is unavailable'],
      ]);
      expect(world.stored).toMatchObject({ brands: {}, organizations: {} });
    });
  });

  describe('deleting a voice', () => {
    it('removes a clone everywhere and clears the defaults that used it', async () => {
      store(CLONE, { metadataLabel: 'Rachel' });
      world.stored.elevenLabs = ['external-1'];
      const used = {
        defaultVoiceId: 'clone-1',
        defaultVoiceRef: { internalVoiceId: 'clone-1', source: 'cloned' },
      };
      world.stored.organizations['org-1'] = { ...used };
      world.stored.brands['brand-a'] = { ...used };
      world.shown = { brand: used, organization: used };
      const { user } = openPage();

      await user.click(await button('Delete Clone One'));

      await waitFor(() =>
        expect(screen.queryByText('Clone One')).not.toBeInTheDocument(),
      );
      expect(listed()).toEqual(['Rachel']);
      expect(world.stored.elevenLabs).toEqual([]);
      expect(organizationDefault()).toEqual({
        defaultVoiceId: null,
        defaultVoiceProvider: null,
        defaultVoiceRef: null,
      });
      expect(brandDefault()).toEqual({
        defaultVoiceId: null,
        defaultVoiceRef: null,
      });
      expect(world.messages).toContainEqual(['success', 'Voice deleted']);
    });

    it('leaves defaults that use another voice', async () => {
      store(CLONE);
      const other = { defaultVoiceId: 'voice-9' };
      world.stored.organizations['org-1'] = { ...other };
      world.shown = { brand: {}, organization: other };
      const { user } = openPage();

      await user.click(await button('Delete Clone One'));

      expect(await screen.findByText('No voices available yet')).toBeVisible();
      expect(organizationDefault()).toEqual(other);
      expect(brandDefault()).toBeUndefined();
    });

    it('unlinks an imported voice and leaves it in ElevenLabs', async () => {
      store({ ...IMPORTED, metadataLabel: 'Account Voice' });
      world.stored.elevenLabs = ['external-1'];
      const { user } = openPage();
      expect(await screen.findByText('Imported')).toBeVisible();

      await user.click(await button('Delete Account Voice'));

      expect(await screen.findByText('No voices available yet')).toBeVisible();
      expect(world.stored.elevenLabs).toEqual(['external-1']);
    });

    it('says so when it fails and keeps the voice', async () => {
      store(CLONE);
      world.failures.delete = new Error('down');
      const { user } = openPage();

      await user.click(await button('Delete Clone One'));

      await waitFor(() =>
        expect(world.messages).toEqual([['error', 'Failed to delete voice']]),
      );
      expect(listed()).toEqual(['Clone One']);
    });

    it('is not offered for a voice of the catalog', async () => {
      store(CATALOG_VOICE);
      openPage();
      await screen.findByTestId('voice-catalog-list');

      expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
    });
  });

  describe('sharing an imported voice', () => {
    const share = () =>
      screen.queryByRole('button', { name: 'Share with every brand' });

    it('makes it available to every brand and marks it', async () => {
      store(IMPORTED);
      const { user } = openPage();

      await user.click(await button('Share with every brand'));

      expect(await screen.findByText('All brands')).toBeVisible();
      expect(share()).toBeNull();
      expect(world.messages).toEqual([
        ['success', 'Rachel is now available to every brand.'],
      ]);
    });

    it('says so when it fails', async () => {
      store(IMPORTED);
      world.failures.share = new Error('down');
      const { user } = openPage();

      await user.click(await button('Share with every brand'));

      await waitFor(() =>
        expect(world.messages).toEqual([
          ['error', 'This voice could not be shared.'],
        ]),
      );
      expect(screen.queryByText('All brands')).toBeNull();
      expect(share()).toBeEnabled();
    });

    it.each([
      ['an owner', true, 1],
      ['a member', false, 0],
    ])(
      '%s sees whether they can delete a shared voice',
      async (_who, isManager, buttons) => {
        world.isManager = isManager;
        store({ ...IMPORTED, brandId: undefined });
        openPage();

        expect(await screen.findByText('All brands')).toBeVisible();
        expect(share()).toBeNull();
        expect(
          screen.queryAllByRole('button', { name: 'Delete Rachel' }),
        ).toHaveLength(buttons);
      },
    );

    it.each([
      ['a member', false, IMPORTED],
      [
        'a voice that was not imported',
        true,
        { voiceSource: 'cloned' } as const,
      ],
    ])('is not offered for %s', async (_case, isManager, voice) => {
      world.isManager = isManager;
      store(voice);
      openPage();

      expect(await button('Delete Rachel')).toBeVisible();
      expect(share()).toBeNull();
    });
  });
});
