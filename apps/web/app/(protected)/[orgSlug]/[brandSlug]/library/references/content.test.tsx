import { paginatedResponse } from '@app-tests/paginated-response';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type {
  BrandCharacterListItem,
  IPaginatedResponse,
} from '@genfeedai/contracts/interfaces';
import type { AutoPaginationProps } from '@props/ui/navigation/pagination.props';

// @vitest-environment jsdom
('use client');

import {
  IngredientStatus,
  MemberRole,
  PageScope,
  PersonaAvailabilityMode,
} from '@genfeedai/contracts';
import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LibraryCharactersPage from './content';

const mocks = vi.hoisted(() => {
  const composeSheetPrompt = vi.fn();
  const createFromSheet = vi.fn();
  const listCharactersPage = vi.fn();
  const updateAvailability = vi.fn();
  const moveOwnership = vi.fn();
  const listGrants = vi.fn();
  const addReferences = vi.fn();
  const removeReference = vi.fn();
  const reorderReferences = vi.fn();
  const openGallery = vi.fn();
  const openUpload = vi.fn();
  const listAllCharacters = vi.fn();
  const previewMerge = vi.fn();
  const mergeInto = vi.fn();
  const getUsage = vi.fn();
  const deleteCharacter = vi.fn();
  const listGrantableOrganizations = vi.fn();
  const grantToOrganization = vi.fn();
  const revokeGrant = vi.fn();
  const postImage = vi.fn();
  const personasService = {
    addReferences,
    composeSheetPrompt,
    createFromSheet,
    delete: deleteCharacter,
    getUsage,
    grantToOrganization,
    listAllCharacters,
    mergeInto,
    previewMerge,
    listCharactersPage,
    listGrantableOrganizations,
    listGrants,
    moveOwnership,
    removeReference,
    reorderReferences,
    revokeGrant,
    updateAvailability,
  };
  const imagesService = {
    findByIds: vi.fn(async (ids: string[]) =>
      ids.map((id) => ({
        id,
        ingredientUrl: `https://cdn.test/ingredients/images/${id}`,
      })),
    ),
    post: postImage,
  };
  return {
    addReferences,
    brandId: 'brand-1',
    deleteCharacter,
    getUsage,
    listAllCharacters,
    mergeInto,
    openGallery,
    openUpload,
    previewMerge,
    removeReference,
    reorderReferences,
    role: undefined as string | undefined,
    grantToOrganization,
    listGrantableOrganizations,
    listGrants,
    moveOwnership,
    revokeGrant,
    updateAvailability,
    composeSheetPrompt,
    createFromSheet,
    getImagesService: async () => imagesService,
    getPersonasService: async () => personasService,
    listCharactersPage,
    postImage,
  };
});

vi.mock('next/image', () => ({
  default: ({
    alt,
    src,
    ...props
  }: {
    alt: string;
    src: string;
    'data-testid'?: string;
  }) => (
    <span data-src={src} data-testid={props['data-testid']}>
      {alt}
    </span>
  ),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useLocale: () => 'en',
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: mocks.brandId,
    brands: [
      { id: 'brand-1', label: 'Personal brand' },
      { id: 'brand-2', label: 'Podcast' },
      { id: 'brand-3', label: 'Newsletter' },
    ],
    organizationId: 'org-1',
  }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useGalleryModal: () => ({
      closeGallery: vi.fn(),
      openGallery: mocks.openGallery,
    }),
    useUploadModal: () => ({
      closeUpload: vi.fn(),
      openUpload: mocks.openUpload,
    }),
  }),
);

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: () => null,
}));

vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => mocks.role,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => {
    const created = factory('test-token') as { listCharactersPage?: unknown };
    if (
      created &&
      typeof created === 'object' &&
      'listCharactersPage' in created
    ) {
      return mocks.getPersonasService;
    }
    if (created && typeof created === 'object' && 'elements' in created) {
      return async () => created;
    }
    return mocks.getImagesService;
  },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/main/library/references',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({ totalLabel, totals }: AutoPaginationProps) => (
    <nav aria-label="pagination">
      {totals?.totalDocs} {totalLabel} / {totals?.totalPages} pages
    </nav>
  ),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/main${path}` }),
}));

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({ subscribe: vi.fn(() => vi.fn()) }),
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    ingredientsEndpoint: 'https://cdn.test/ingredients',
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: vi.fn(),
      success: vi.fn(),
      warning: vi.fn(),
    }),
  },
}));

vi.mock('@services/core/socket-manager.service', () => ({
  createMediaHandler: vi.fn(),
}));

vi.mock('@services/content/personas.service', () => ({
  PersonasService: {
    getInstance: () => ({
      addReferences: mocks.addReferences,
      composeSheetPrompt: mocks.composeSheetPrompt,
      createFromSheet: mocks.createFromSheet,
      delete: mocks.deleteCharacter,
      getUsage: mocks.getUsage,
      listAllCharacters: mocks.listAllCharacters,
      mergeInto: mocks.mergeInto,
      previewMerge: mocks.previewMerge,
      grantToOrganization: mocks.grantToOrganization,
      listCharactersPage: mocks.listCharactersPage,
      listGrantableOrganizations: mocks.listGrantableOrganizations,
      listGrants: mocks.listGrants,
      moveOwnership: mocks.moveOwnership,
      removeReference: mocks.removeReference,
      reorderReferences: mocks.reorderReferences,
      revokeGrant: mocks.revokeGrant,
      updateAvailability: mocks.updateAvailability,
    }),
  },
}));

// The brand page reads the merged list; it carries the same characters here.
vi.mock('@services/content/library-elements.service', () => ({
  LibraryElementsService: {
    getInstance: () => ({
      listPage: async (query: object, signal: AbortSignal) => {
        const page = (await mocks.listCharactersPage(
          query,
          signal,
        )) as IPaginatedResponse<BrandCharacterListItem>;
        return {
          ...page,
          items: page.items.map(({ avatarIngredientId, ...character }) => ({
            ...character,
            coverIngredientId: avatarIngredientId ?? null,
            kind: 'CHARACTER',
          })),
        };
      },
    }),
  },
}));

vi.mock('@services/ingredients/images.service', () => ({
  ImagesService: {
    getInstance: () => ({
      post: mocks.postImage,
    }),
  },
}));

async function showRowMenu(name: string) {
  fireEvent.keyDown(
    await screen.findByRole('button', { name: `More actions for ${name}` }),
    { key: 'Enter' },
  );
  return screen.findAllByRole('menuitem');
}

async function readRowMenu(name: string) {
  return (await showRowMenu(name)).map((item) => item.textContent);
}

async function openRowMenu(name: string, item: string) {
  await showRowMenu(name);
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
}

/** Opens a select box and picks one of its options. */
async function chooseOption(control: string, option: string) {
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  await user.click(await screen.findByRole('combobox', { name: control }));
  await user.click(await screen.findByRole('option', { name: option }));
}

function renderPage() {
  return render(<LibraryCharactersPage />, { wrapper: queryClientWrapper() });
}

describe('LibraryCharactersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brandId = 'brand-1';
    mocks.role = MemberRole.USER;
    mocks.listCharactersPage.mockResolvedValue(paginatedResponse([]));
    mocks.updateAvailability.mockResolvedValue({ id: 'p1' });
    mocks.moveOwnership.mockResolvedValue({ id: 'p1' });
    mocks.listGrants.mockResolvedValue([]);
    mocks.listGrantableOrganizations.mockResolvedValue([]);
    mocks.grantToOrganization.mockResolvedValue(undefined);
    mocks.revokeGrant.mockResolvedValue(undefined);
    mocks.composeSheetPrompt.mockResolvedValue({
      prompt:
        'CHARACTER REFERENCE SHEET PRESET v1.0.0\n<<<CHARACTER_DESCRIPTION>>>a tall woman<<<END_CHARACTER_DESCRIPTION>>>',
    });
    mocks.postImage.mockResolvedValue({
      id: 'img-1',
      status: IngredientStatus.GENERATED,
      url: 'https://cdn.test/img-1.jpg',
    });
    mocks.createFromSheet.mockResolvedValue({
      handle: 'anna',
      id: 'p1',
      label: 'Anna',
    });
  });

  it('keeps the page title when no brand is available', () => {
    mocks.brandId = '';
    renderPage();

    expect(
      screen.getByRole('heading', { level: 1, name: 'References' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders section chrome and the characters table while the list loads', async () => {
    let resolveListCharacters!: (page: IPaginatedResponse<unknown>) => void;
    mocks.listCharactersPage.mockReturnValue(
      new Promise((resolve) => {
        resolveListCharacters = resolve;
      }),
    );

    renderPage();

    // #5502: the page is Library References; characters are its first type.
    expect(
      screen.getByRole('heading', { level: 1, name: 'References' }),
    ).toBeInTheDocument();

    await act(async () => {
      resolveListCharacters(paginatedResponse([]));
    });
    await waitFor(() => {
      expect(screen.getByText('References')).toBeInTheDocument();
    });
  });

  it("lists every brand's characters at organization scope without a create action", async () => {
    mocks.listCharactersPage.mockResolvedValue(
      paginatedResponse([
        {
          avatarIngredientId: null,
          handle: 'anna',
          id: 'p1',
          label: 'Anna',
          owningBrandName: 'Podcast',
          referenceIngredientIds: [],
        },
      ]),
    );

    render(<LibraryCharactersPage scope={PageScope.ORGANIZATION} />, {
      wrapper: queryClientWrapper(),
    });

    expect(await screen.findByText('Anna')).toBeInTheDocument();
    expect(mocks.listCharactersPage).toHaveBeenCalledWith(
      expect.objectContaining({ allBrands: true }),
      expect.anything(),
    );
    expect(screen.queryByRole('button', { name: 'New character' })).toBeNull();
  });

  it('adds no footer link and a single creation action', async () => {
    renderPage();
    await screen.findByText('New character');
    expect(
      screen.queryByRole('link', {
        name: 'Learn how to create, save, and reuse characters',
      }),
    ).toBeNull();
    expect(
      screen.getAllByRole('button', { name: 'New character' }),
    ).toHaveLength(1);
  });

  it('opens the create dialog and generates a sheet from the description', async () => {
    renderPage();

    fireEvent.click(await screen.findByText('New character'));

    await screen.findByTestId('character-description');
    fireEvent.change(screen.getByTestId('character-description'), {
      target: { value: 'a tall woman' },
    });
    fireEvent.click(screen.getByTestId('generate-sheet'));

    await waitFor(() => {
      expect(mocks.composeSheetPrompt).toHaveBeenCalledWith({
        description: 'a tall woman',
        isNonHumanoid: false,
      });
    });
    expect(mocks.postImage).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('CHARACTER REFERENCE SHEET PRESET'),
      }),
    );
    expect(mocks.createFromSheet).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByTestId('candidate-image')).toHaveAttribute(
        'data-src',
        'https://cdn.test/ingredients/images/img-1',
      );
    });
  });

  it('does not create a persona when the candidate is discarded', async () => {
    renderPage();

    fireEvent.click(await screen.findByText('New character'));
    await screen.findByTestId('character-description');

    fireEvent.change(screen.getByTestId('character-description'), {
      target: { value: 'a tall woman' },
    });
    fireEvent.click(screen.getByTestId('generate-sheet'));
    await screen.findByTestId('candidate-image');

    fireEvent.click(screen.getByTestId('discard-sheet'));

    expect(mocks.createFromSheet).not.toHaveBeenCalled();
    expect(screen.queryByTestId('candidate-image')).not.toBeInTheDocument();
    expect(screen.getByTestId('generate-sheet')).toBeInTheDocument();
  });

  it('creates a persona from the approved sheet', async () => {
    renderPage();

    fireEvent.click(await screen.findByText('New character'));
    await screen.findByTestId('character-description');

    fireEvent.change(screen.getByTestId('character-description'), {
      target: { value: 'a tall woman' },
    });
    fireEvent.click(screen.getByTestId('generate-sheet'));
    await screen.findByTestId('candidate-image');

    fireEvent.click(screen.getByTestId('approve-sheet'));
    fireEvent.change(screen.getByTestId('character-name'), {
      target: { value: 'Anna' },
    });
    fireEvent.change(screen.getByTestId('character-handle'), {
      target: { value: 'anna' },
    });
    fireEvent.click(screen.getByTestId('create-character'));

    await waitFor(() => {
      expect(mocks.createFromSheet).toHaveBeenCalledWith({
        assetId: 'img-1',
        handle: 'anna',
        label: 'Anna',
      });
    });
  });

  describe('shared characters', () => {
    const sharedCharacter = {
      availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
      availableBrandCount: 3,
      availableBrandIds: [],
      handle: 'anna',
      id: 'p1',
      isShared: true,
      label: 'Anna',
      owningBrandId: 'brand-2',
      owningBrandName: 'Podcast',
      referenceIngredientIds: [],
    };
    const privateCharacter = {
      availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
      availableBrandCount: 1,
      availableBrandIds: [],
      handle: 'ben',
      id: 'p2',
      isShared: false,
      label: 'Ben',
      owningBrandId: 'brand-1',
      owningBrandName: 'Personal brand',
      referenceIngredientIds: [],
    };

    it('names no brand when the owning brand is hidden from the member', async () => {
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([{ ...sharedCharacter, owningBrandName: null }]),
      );
      renderPage();

      expect(
        (await screen.findAllByText('Shared with all brands'))[0],
      ).toBeVisible();
    });

    it('pages the character list from the server', async () => {
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([privateCharacter]),
      );
      renderPage();

      expect(await screen.findByText('Ben')).toBeVisible();
      expect(
        screen.getByRole('navigation', { name: 'pagination' }),
      ).toHaveTextContent('1 reference / 1 pages');
      expect(mocks.listCharactersPage).toHaveBeenCalledWith(
        { kind: [], limit: ITEMS_PER_PAGE, page: 1, q: '' },
        expect.any(AbortSignal),
      );
    });

    it('shows a shared badge with the owning brand and brand count', async () => {
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([sharedCharacter, privateCharacter]),
      );
      renderPage();

      expect(
        await screen.findByText('Shared by Podcast with all brands'),
      ).toBeInTheDocument();
      expect(screen.getAllByText('Shared', { exact: false })).toHaveLength(1);
    });

    it('hides availability controls from members who are not owners or admins', async () => {
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([sharedCharacter]),
      );
      renderPage();

      await screen.findByText('Shared by Podcast with all brands');
      expect(await readRowMenu('Anna')).not.toContain('Availability');
    });

    it('lets an admin change availability to all brands in one action', async () => {
      mocks.role = MemberRole.ADMIN;
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([privateCharacter]),
      );
      renderPage();

      await openRowMenu('Ben', 'Availability');
      fireEvent.click(await screen.findByRole('radio', { name: /All brands/ }));
      fireEvent.click(screen.getByTestId('save-availability'));

      await waitFor(() => {
        expect(mocks.updateAvailability).toHaveBeenCalledWith('p2', {
          brandIds: [],
          mode: PersonaAvailabilityMode.ALL_BRANDS,
        });
      });
    });

    describe('granting to another organization (#6037)', () => {
      const organizations = [
        {
          brands: [
            { id: 'brand-x', label: 'Show', logoUrl: null },
            { id: 'brand-y', label: 'Clips', logoUrl: null },
          ],
          id: 'org-2',
          label: 'ShipShit Show',
          logoUrl: null,
        },
      ];

      it('shows a Granted by badge and no manage control for a granted character', async () => {
        mocks.role = MemberRole.ADMIN;
        mocks.listCharactersPage.mockResolvedValue(
          paginatedResponse([
            {
              ...sharedCharacter,
              grantedByOrganizationName: 'Vincent Shipshit',
              id: 'pg',
              isGranted: true,
              isShared: false,
              label: 'Granted Gina',
            },
          ]),
        );
        renderPage();

        expect(
          await screen.findByText('Granted by Vincent Shipshit'),
        ).toBeInTheDocument();
        expect(await readRowMenu('Granted Gina')).not.toContain('Availability');
      });

      it('grants an owned character to an administered organization for selected brands', async () => {
        mocks.role = MemberRole.OWNER;
        mocks.listCharactersPage.mockResolvedValue(
          paginatedResponse([privateCharacter]),
        );
        mocks.listGrantableOrganizations.mockResolvedValue(organizations);
        renderPage();

        await openRowMenu('Ben', 'Availability');
        await chooseOption('Organization', 'ShipShit Show');
        fireEvent.click(
          await screen.findByRole('radio', { name: 'Selected brands' }),
        );
        expect(screen.getByTestId('grant-character')).toBeDisabled();
        await chooseOption('Brands that can use the character', 'Show');
        fireEvent.click(screen.getByTestId('grant-character'));

        await waitFor(() => {
          expect(mocks.grantToOrganization).toHaveBeenCalledWith('p2', {
            brandIds: ['brand-x'],
            mode: PersonaAvailabilityMode.SELECTED_BRANDS,
            recipientOrganizationId: 'org-2',
          });
        });
      });

      it('lists active grants and revokes one', async () => {
        mocks.role = MemberRole.OWNER;
        mocks.listCharactersPage.mockResolvedValue(
          paginatedResponse([privateCharacter]),
        );
        mocks.listGrants.mockResolvedValue([
          {
            availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
            availableBrandIds: [],
            grantedAt: '2026-10-04T00:00:00.000Z',
            id: 'grant-1',
            recipientOrganizationId: 'org-2',
            recipientOrganizationName: 'ShipShit Show',
          },
        ]);
        renderPage();

        await openRowMenu('Ben', 'Availability');
        expect(await screen.findByTestId('grants-list')).toHaveTextContent(
          'ShipShit Show',
        );
        fireEvent.click(
          screen.getByRole('button', {
            name: 'Revoke the grant to ShipShit Show',
          }),
        );

        await waitFor(() => {
          expect(mocks.revokeGrant).toHaveBeenCalledWith('p2', 'grant-1');
        });
      });

      it('paints the cached grants at once when the dialog is reopened', async () => {
        mocks.role = MemberRole.OWNER;
        mocks.listCharactersPage.mockResolvedValue(
          paginatedResponse([privateCharacter]),
        );
        mocks.listGrants.mockResolvedValue([
          {
            availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
            availableBrandIds: [],
            grantedAt: '2026-10-04T00:00:00.000Z',
            id: 'grant-1',
            recipientOrganizationId: 'org-2',
            recipientOrganizationName: 'ShipShit Show',
          },
        ]);
        mocks.listGrantableOrganizations.mockResolvedValue(organizations);
        const client = createTestQueryClient();
        const firstVisit = render(<LibraryCharactersPage />, {
          wrapper: queryClientWrapper(client),
        });
        await openRowMenu('Ben', 'Availability');
        expect(
          await screen.findByRole('button', {
            name: 'Revoke the grant to ShipShit Show',
          }),
        ).toBeInTheDocument();
        firstVisit.unmount();

        mocks.listGrants.mockReturnValue(new Promise(() => {}));
        mocks.listGrantableOrganizations.mockReturnValue(new Promise(() => {}));
        render(<LibraryCharactersPage />, {
          wrapper: queryClientWrapper(client),
        });
        await openRowMenu('Ben', 'Availability');

        expect(
          screen.getByRole('button', {
            name: 'Revoke the grant to ShipShit Show',
          }),
        ).toBeInTheDocument();
        expect(
          screen.getByRole('combobox', { name: 'Organization' }),
        ).toBeInTheDocument();
      });

      it('offers no grant control when the member administers no other organization', async () => {
        mocks.role = MemberRole.OWNER;
        mocks.listCharactersPage.mockResolvedValue(
          paginatedResponse([privateCharacter]),
        );
        renderPage();

        await openRowMenu('Ben', 'Availability');
        await screen.findByTestId('character-availability');

        await waitFor(() =>
          expect(
            screen.queryByTestId('character-grants'),
          ).not.toBeInTheDocument(),
        );
      });
    });

    it('lets an admin move a shared character to another brand it is available to', async () => {
      mocks.role = MemberRole.ADMIN;
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([sharedCharacter]),
      );
      renderPage();

      await openRowMenu('Anna', 'Availability');
      expect(screen.getByTestId('move-ownership')).toBeDisabled();
      await chooseOption('Owning brand', 'Newsletter');
      fireEvent.click(screen.getByTestId('move-ownership'));

      await waitFor(() => {
        expect(mocks.moveOwnership).toHaveBeenCalledWith('p1', 'brand-3');
      });
    });

    it('does not offer an ownership move for a character owned by one brand', async () => {
      mocks.role = MemberRole.ADMIN;
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([privateCharacter]),
      );
      renderPage();

      await openRowMenu('Ben', 'Availability');
      await screen.findByTestId('character-availability');

      expect(
        screen.queryByTestId('character-ownership'),
      ).not.toBeInTheDocument();
    });

    it('offers selected brands with the owning brand locked on', async () => {
      mocks.role = MemberRole.OWNER;
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([sharedCharacter]),
      );
      renderPage();

      await openRowMenu('Anna', 'Availability');
      fireEvent.click(
        await screen.findByRole('radio', { name: /Selected brands/ }),
      );

      await chooseOption('Brands that can use this character', 'Newsletter');
      const owner = screen.getByRole('option', { name: 'Podcast (owner)' });
      expect(owner).toHaveAttribute('aria-selected', 'true');
      expect(owner).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(screen.getByTestId('save-availability'));

      await waitFor(() => {
        expect(mocks.updateAvailability).toHaveBeenCalledWith('p1', {
          brandIds: ['brand-3'],
          mode: PersonaAvailabilityMode.SELECTED_BRANDS,
        });
      });
    });

    it('sends the availability choice when an admin creates from a sheet', async () => {
      mocks.role = MemberRole.ADMIN;
      renderPage();

      fireEvent.click(await screen.findByText('New character'));
      await screen.findByTestId('character-description');
      fireEvent.change(screen.getByTestId('character-description'), {
        target: { value: 'a tall woman' },
      });
      fireEvent.click(screen.getByTestId('generate-sheet'));
      await screen.findByTestId('candidate-image');
      fireEvent.click(screen.getByTestId('approve-sheet'));
      fireEvent.change(screen.getByTestId('character-name'), {
        target: { value: 'Anna' },
      });
      fireEvent.change(screen.getByTestId('character-handle'), {
        target: { value: 'anna' },
      });
      fireEvent.click(screen.getByRole('radio', { name: /All brands/ }));
      fireEvent.click(screen.getByTestId('create-character'));

      await waitFor(() => {
        expect(mocks.createFromSheet).toHaveBeenCalledWith({
          assetId: 'img-1',
          availability: {
            brandIds: [],
            mode: PersonaAvailabilityMode.ALL_BRANDS,
          },
          handle: 'anna',
          label: 'Anna',
        });
      });
    });

    it('does not offer availability to non-admins creating a character', async () => {
      renderPage();

      fireEvent.click(await screen.findByText('New character'));
      await screen.findByTestId('character-description');
      fireEvent.change(screen.getByTestId('character-description'), {
        target: { value: 'a tall woman' },
      });
      fireEvent.click(screen.getByTestId('generate-sheet'));
      await screen.findByTestId('candidate-image');
      fireEvent.click(screen.getByTestId('approve-sheet'));

      expect(
        screen.queryByTestId('character-availability'),
      ).not.toBeInTheDocument();
    });
  });

  describe('managing reference images (#7004)', () => {
    const anna = {
      avatarIngredientId: 'img-a',
      handle: 'anna',
      id: 'p1',
      label: 'Anna',
      referenceIngredientIds: ['img-a', 'img-b'],
    };

    async function openManageDialog() {
      renderPage();
      await openRowMenu('Anna', 'Pictures');
      return screen.findByRole('dialog');
    }

    function referenceOrder(dialog: HTMLElement): string[] {
      return within(dialog)
        .queryAllByText(/^Picture \d+ of Anna$/)
        .map((image) => image.getAttribute('data-src') ?? '');
    }

    it('shows the ordered reference thumbnails on the row', async () => {
      mocks.listCharactersPage.mockResolvedValue(paginatedResponse([anna]));
      renderPage();

      // The first cell repeats the pictures for phones, where columns hide.
      const cells = await screen.findAllByRole('cell', { name: /2 of 14/ });
      expect(cells).toHaveLength(2);
      expect(
        (await within(cells[1]).findAllByText(/^Picture \d+ of Anna$/)).map(
          (image) => image.getAttribute('data-src'),
        ),
      ).toEqual([
        'https://cdn.test/ingredients/images/img-a',
        'https://cdn.test/ingredients/images/img-b',
      ]);
    });

    it('persists a new order and promotes the first reference to primary', async () => {
      mocks.listCharactersPage.mockResolvedValue(paginatedResponse([anna]));
      mocks.reorderReferences.mockResolvedValue([
        { ingredientId: 'img-b', position: 0 },
        { ingredientId: 'img-a', position: 1 },
      ]);
      const dialog = await openManageDialog();

      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Move picture 2 earlier' }),
      );

      await waitFor(() =>
        expect(mocks.reorderReferences).toHaveBeenCalledWith('p1', [
          'img-b',
          'img-a',
        ]),
      );
      await waitFor(() =>
        expect(referenceOrder(dialog)).toEqual([
          'https://cdn.test/ingredients/images/img-b',
          'https://cdn.test/ingredients/images/img-a',
        ]),
      );
    });

    it('removes a reference and keeps the next one as primary', async () => {
      mocks.listCharactersPage.mockResolvedValue(paginatedResponse([anna]));
      mocks.removeReference.mockResolvedValue([
        { ingredientId: 'img-b', position: 0 },
      ]);
      const dialog = await openManageDialog();

      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Remove picture 1' }),
      );

      await waitFor(() =>
        expect(mocks.removeReference).toHaveBeenCalledWith('p1', 'img-a'),
      );
      await waitFor(() =>
        expect(referenceOrder(dialog)).toEqual([
          'https://cdn.test/ingredients/images/img-b',
        ]),
      );
      expect(
        within(dialog).getByRole('button', { name: 'Remove picture 1' }),
      ).toBeDisabled();
    });

    it('appends images picked from the Library', async () => {
      mocks.listCharactersPage.mockResolvedValue(paginatedResponse([anna]));
      mocks.addReferences.mockResolvedValue([
        { ingredientId: 'img-a', position: 0 },
        { ingredientId: 'img-b', position: 1 },
        { ingredientId: 'img-c', position: 2 },
      ]);
      const dialog = await openManageDialog();

      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Add from Library' }),
      );

      expect(mocks.openGallery).toHaveBeenCalledWith(
        expect.objectContaining({ maxSelectableItems: 12 }),
      );
      const { onSelect } = mocks.openGallery.mock.calls[0][0] as {
        onSelect: (items: Array<{ id: string; isDeleted?: boolean }>) => void;
      };
      onSelect([
        { id: 'img-b' },
        { id: 'img-c' },
        { id: 'img-d', isDeleted: true },
      ]);

      await waitFor(() =>
        expect(mocks.addReferences).toHaveBeenCalledWith('p1', ['img-c']),
      );
      await waitFor(() => expect(referenceOrder(dialog)).toHaveLength(3));
    });

    it('uploads new pictures to the brand and adds them to the character', async () => {
      mocks.listCharactersPage.mockResolvedValue(paginatedResponse([anna]));
      mocks.addReferences.mockResolvedValue([
        { ingredientId: 'img-a', position: 0 },
        { ingredientId: 'img-b', position: 1 },
        { ingredientId: 'img-new', position: 2 },
      ]);
      renderPage();
      fireEvent.click(
        (
          await screen.findAllByRole('button', {
            name: 'Add pictures of Anna',
          })
        )[0],
      );
      const dialog = await screen.findByRole('dialog');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));

      expect(mocks.openUpload).toHaveBeenCalledWith(
        expect.objectContaining({
          maxFiles: 12,
          parentId: 'brand-1',
          parentModel: 'Brand',
        }),
      );
      const { onComplete } = mocks.openUpload.mock.calls[0][0] as {
        onComplete: (uploaded: Array<{ id: string }>) => void;
      };
      // Closing the upload without a file reports an empty list.
      onComplete([]);
      expect(mocks.addReferences).not.toHaveBeenCalled();
      onComplete([{ id: 'img-new' }]);

      await waitFor(() =>
        expect(mocks.addReferences).toHaveBeenCalledWith('p1', ['img-new']),
      );
      await waitFor(() => expect(referenceOrder(dialog)).toHaveLength(3));
    });

    it('explains the 14 image limit instead of adding more', async () => {
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([
          {
            ...anna,
            referenceIngredientIds: Array.from(
              { length: 14 },
              (_, index) => `img-${index}`,
            ),
          },
        ]),
      );
      const dialog = await openManageDialog();

      expect(
        within(dialog).getByText(
          'A character can have up to 14 pictures. Remove one to add another.',
        ),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole('button', { name: 'Add from Library' }),
      ).toBeDisabled();
      expect(mocks.openGallery).not.toHaveBeenCalled();
    });

    it('does not offer reference management for a granted character', async () => {
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([
          { ...anna, grantedByOrganizationName: 'Acme', isGranted: true },
        ]),
      );
      renderPage();

      await screen.findByText('@anna');
      expect(await readRowMenu('Anna')).toEqual(['View in Library']);
    });
  });

  describe('merging and deleting', () => {
    const anna = {
      avatarIngredientId: 'img-a',
      handle: 'anna',
      id: 'p1',
      label: 'Anna',
      referenceIngredientIds: ['img-a'],
    };
    const copy = {
      avatarIngredientId: 'img-c',
      handle: 'anna-2',
      id: 'p2',
      label: 'Anna copy',
      referenceIngredientIds: ['img-c'],
    };
    const usage = {
      connectedAccountCount: 0,
      grantedOrganizationNames: [],
      hasVoice: false,
      isAutopilotEnabled: false,
      isUsedInOtherBrands: false,
      mediaCount: 12,
      pictureCount: 1,
      postCount: 2,
      scheduledPostCount: 1,
      trainingCount: 0,
    };

    beforeEach(() => {
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([anna, copy]),
      );
      mocks.listAllCharacters.mockResolvedValue([
        anna,
        copy,
        { ...anna, id: 'p3', isGranted: true, label: 'Granted Gina' },
        { ...anna, id: 'p4', isShared: true, label: 'Shared Sam' },
      ]);
      mocks.getUsage.mockResolvedValue(usage);
      mocks.previewMerge.mockResolvedValue({
        addedBrandNames: ['Podcast'],
        isAutopilotStopping: false,
        isVoiceMoving: false,
        leftOutIngredientIds: [],
        organizationNamesGainingPictures: [],
        referenceIngredientIds: ['img-a', 'img-c'],
        usage,
      });
      mocks.mergeInto.mockResolvedValue(undefined);
      mocks.deleteCharacter.mockResolvedValue({ id: 'p2' });
    });

    async function chooseKept(dialog: HTMLElement, name: RegExp) {
      const user = userEvent.setup();
      const select = within(dialog).getByRole('combobox');
      await waitFor(() => expect(select).toBeEnabled());
      await user.click(select);
      await user.click(await screen.findByRole('option', { name }));
    }

    it('merges only into the character the person picks, after showing what happens', async () => {
      renderPage();
      await openRowMenu('Anna copy', 'Merge into another character…');
      const dialog = await screen.findByRole('dialog');

      expect(
        within(dialog).getByRole('button', { name: 'Merge' }),
      ).toBeDisabled();
      expect(mocks.previewMerge).not.toHaveBeenCalled();

      await chooseKept(dialog, /^Anna \(@anna\)$/);

      expect(
        await within(dialog).findByText(
          '12 images and videos and 2 posts move to Anna.',
        ),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByText('Anna becomes available to Podcast.'),
      ).toBeInTheDocument();
      expect(mocks.previewMerge).toHaveBeenCalledWith(
        'p1',
        'p2',
        expect.any(AbortSignal),
      );
      mocks.listCharactersPage.mockResolvedValue(paginatedResponse([anna]));
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Merge into Anna' }),
      );

      await waitFor(() =>
        expect(mocks.mergeInto).toHaveBeenCalledWith('p1', 'p2'),
      );
      await waitFor(() =>
        expect(screen.queryByText('@anna-2')).not.toBeInTheDocument(),
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('offers only characters the viewer may change', async () => {
      renderPage();
      await openRowMenu('Anna copy', 'Merge into another character…');
      const dialog = await screen.findByRole('dialog');
      const user = userEvent.setup();
      const select = within(dialog).getByRole('combobox');
      await waitFor(() => expect(select).toBeEnabled());
      await user.click(select);

      expect(
        (await screen.findAllByRole('option')).map((item) => item.textContent),
      ).toEqual(['Anna (@anna)']);
    });

    it('says why two characters cannot be merged and merges nothing', async () => {
      mocks.previewMerge.mockRejectedValue({
        response: {
          data: {
            errors: [
              {
                detail: 'Anna copy is shared with Acme.',
                status: '400',
                title: 'Validation failed',
              },
            ],
          },
        },
      });
      renderPage();
      await openRowMenu('Anna copy', 'Merge into another character…');
      const dialog = await screen.findByRole('dialog');
      await chooseKept(dialog, /^Anna \(@anna\)$/);

      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'Anna copy is shared with Acme.',
      );
      expect(
        within(dialog).getByRole('button', { name: 'Merge into Anna' }),
      ).toBeDisabled();
    });

    it('says what still uses a character before it deletes it', async () => {
      let resolveUsage: (value: typeof usage) => void = () => undefined;
      mocks.getUsage.mockReturnValue(
        new Promise((resolve) => {
          resolveUsage = resolve;
        }),
      );
      renderPage();
      await openRowMenu('Anna copy', 'Delete character');
      const dialog = await screen.findByRole('dialog');
      const confirm = within(dialog).getByRole('button', {
        name: 'Delete character',
      });

      expect(confirm).toBeDisabled();
      await act(async () => resolveUsage(usage));

      expect(
        await within(dialog).findByText('1 scheduled post'),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByText('12 images and videos in the Library'),
      ).toBeInTheDocument();
      fireEvent.click(confirm);
      await waitFor(() =>
        expect(mocks.deleteCharacter).toHaveBeenCalledWith('p2'),
      );
    });

    it.each([
      [[], null],
      [['Partner'], 'Partner will see the added pictures too.'],
      [
        ['Partner', 'Studio North'],
        'Partner and Studio North will see the added pictures too.',
      ],
    ])(
      'names the organizations that will see the added pictures: %j',
      async (organizationNamesGainingPictures, line) => {
        mocks.previewMerge.mockResolvedValue({
          addedBrandNames: [],
          isAutopilotStopping: false,
          isVoiceMoving: false,
          leftOutIngredientIds: [],
          organizationNamesGainingPictures,
          referenceIngredientIds: ['img-a', 'img-c'],
          usage,
        });
        renderPage();
        await openRowMenu('Anna copy', 'Merge into another character…');
        const dialog = await screen.findByRole('dialog');
        await chooseKept(dialog, /^Anna \(@anna\)$/);
        await within(dialog).findByText(/move to Anna/);

        const shown = within(dialog).queryByText(/will see the added pictures/);
        expect(shown?.textContent ?? null).toBe(line);
      },
    );

    it('leaves a merge to an owner when a brand out of reach uses the character', async () => {
      const usedElsewhere = { ...usage, isUsedInOtherBrands: true };
      mocks.getUsage.mockResolvedValue(usedElsewhere);
      mocks.previewMerge.mockResolvedValue({
        addedBrandNames: [],
        isAutopilotStopping: false,
        isVoiceMoving: false,
        leftOutIngredientIds: [],
        organizationNamesGainingPictures: [],
        referenceIngredientIds: ['img-a', 'img-c'],
        usage: usedElsewhere,
      });
      renderPage();
      await openRowMenu('Anna copy', 'Delete character');
      expect(
        await screen.findByText("Brands you can't open"),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Merge instead' }));
      await screen.findByText(
        'Anna copy becomes part of the character you keep.',
      );
      const dialog = screen.getByRole('dialog');
      await chooseKept(dialog, /^Anna \(@anna\)$/);

      expect(
        await within(dialog).findByText(
          "Anna copy is also used in brands you can't open. An owner or admin has to merge it.",
        ),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole('button', { name: 'Merge into Anna' }),
      ).toBeDisabled();
      expect(within(dialog).queryByText(/move to Anna/)).toBeNull();
    });

    it('goes from delete to merge for the same character', async () => {
      renderPage();
      await openRowMenu('Anna copy', 'Delete character');
      fireEvent.click(
        await screen.findByRole('button', { name: 'Merge instead' }),
      );

      expect(
        await screen.findByText(
          'Anna copy becomes part of the character you keep.',
        ),
      ).toBeInTheDocument();
      expect(mocks.deleteCharacter).not.toHaveBeenCalled();
    });

    it('leaves a shared character to owners and admins', async () => {
      mocks.listCharactersPage.mockResolvedValue(
        paginatedResponse([{ ...anna, isShared: true }]),
      );
      renderPage();

      expect(await readRowMenu('Anna')).toEqual([
        'Pictures',
        'View in Library',
      ]);
    });
  });

  it('uses the character response totals independently of visible row count', async () => {
    mocks.listCharactersPage.mockResolvedValue(
      paginatedResponse(
        [
          {
            id: 'p1',
            label: 'Anna',
            handle: 'anna',
            avatarIngredientId: null,
            availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
            availableBrandCount: 1,
            availableBrandIds: [],
            owningBrandId: 'brand-1',
            owningBrandName: 'Personal brand',
            isShared: false,
            referenceIngredientIds: [],
          },
        ],
        { totalDocs: 61, totalPages: 5 },
      ),
    );
    renderPage();
    await waitFor(() =>
      expect(
        screen.getByRole('navigation', { name: 'pagination' }),
      ).toHaveTextContent('61 references / 5 pages'),
    );
  });
});
