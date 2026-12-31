import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { CredentialPlatform, IngredientCategory } from '@genfeedai/contracts';
import type { ICredential, IIngredient } from '@genfeedai/contracts/interfaces';
import { createIngredientFixture } from '@genfeedai/helpers/testing/entity-fixtures';
import {
  act,
  fireEvent,
  render as renderView,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactElement, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ModalPostBatch from '@/components/modals/content/batch/ModalPostBatch';

// Mock dependencies
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useFormatter: () => ({
      dateTime: (value: Date, options?: Intl.DateTimeFormatOptions) =>
        new Intl.DateTimeFormat('en-GB', options).format(value),
    }),
    useTranslations: translateFromCatalog,
  };
});

// The results view needs the real dialog that the Modal mock replaces.
vi.mock('@/components/modals/content/batch/ModalPostBatchResultsView', () => ({
  default: () => <p>Publish results</p>,
}));

vi.mock('@ui/modals/modal/Modal', () => ({
  default: ({
    children,
  }: import('react').ComponentProps<
    typeof import('@ui/modals/modal/Modal').default
  >) => <div data-testid="modal">{children}</div>,
}));

vi.mock('@ui/modals/actions/ModalActions', () => ({
  default: ({
    children,
  }: import('react').ComponentProps<
    typeof import('@ui/modals/actions/ModalActions').default
  >) => <div>{children}</div>,
}));

vi.mock('@genfeedai/helpers/ui/modal/modal.helper', () => ({
  closeModal: vi.fn(),
  isModalOpen: vi.fn(() => false),
  openModal: vi.fn(),
}));

vi.mock('@/hooks/ui/use-modal-auto-open/use-modal-auto-open', () => ({
  useModalAutoOpen: vi.fn(),
}));

const { mockGetSettings, mockPush } = vi.hoisted(() => ({
  mockGetSettings: vi.fn(async () => ({ timezone: 'Europe/Paris' })),
  mockPush: vi.fn(),
}));

vi.mock(
  '@genfeedai/contexts/user/brand-context/brand-context',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@genfeedai/contexts/user/brand-context/brand-context')
      >();
    return {
      ...actual,
      useBrand: () => ({ ...actual.useBrand(), organizationId: 'org-1' }),
    };
  },
);

vi.mock('@genfeedai/services/organization/organizations.service', () => ({
  OrganizationsService: {
    getInstance: () => ({ getSettings: mockGetSettings }),
  },
}));

const createPost = vi.hoisted(() => vi.fn(async () => ({ id: 'post-1' })));
vi.mock('@genfeedai/services/content/posts.service', () => ({
  PostsService: { getInstance: () => ({ post: createPost }) },
}));

const { refreshedCredentialIds } = vi.hoisted(() => ({
  refreshedCredentialIds: [] as string[],
}));
vi.mock('@genfeedai/services/organization/credentials.service', () => ({
  CredentialsService: {
    getInstance: () => ({
      refreshCredential: async (id: string) => {
        refreshedCredentialIds.push(id);
      },
    }),
  },
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'brand-slug', orgSlug: 'acme' }),
  usePathname: () => '/acme/brand-slug/library/assets',
  useRouter: () => ({ push: mockPush, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@genfeedai/auth-client/react', () => ({
  useAuth: () => ({
    getToken: vi.fn(async () => 'test-token'),
  }),
}));

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: () => null,
}));

vi.mock('@/components/modals/content/post/ModalPostSetupTab', () => ({
  default: ({
    settings,
  }: import('@genfeedai/props/modals/modal.props').ModalPostSetupTabProps) => (
    <>
      <p>Shared title, caption and time</p>
      <p>{`Organization timezone: ${settings?.timezone ?? 'not loaded'}`}</p>
    </>
  ),
}));

/** Each render gets its own cache unless a spec passes a shared wrapper. */
function render(ui: ReactElement) {
  return renderView(ui, { wrapper: queryClientWrapper() });
}

const startOAuth = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock(
  '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect',
  () => ({
    usePlatformOAuthConnect: () => startOAuth,
  }),
);

/** Stands in for the global modals host, which drops the asset on close. */
function PublishHost({ onClosed }: { onClosed: () => void }) {
  const [ingredient, setIngredient] = useState<IIngredient>();

  return (
    <>
      <p>{`Publishing: ${ingredient?.id ?? 'nothing'}`}</p>
      {['first', 'second'].map((id) => (
        <button
          key={id}
          onClick={() => setIngredient(createIngredientFixture({ id }))}
          type="button"
        >
          {`Publish ${id}`}
        </button>
      ))}
      {ingredient ? (
        <ModalPostBatch
          ingredient={ingredient}
          onConfirm={() => {
            setIngredient(undefined);
            onClosed();
          }}
        />
      ) : null}
    </>
  );
}

describe('ModalPostBatch', () => {
  afterEach(() => {
    vi.useRealTimers();
    refreshedCredentialIds.length = 0;
  });

  const defaultProps = {
    onClose: vi.fn(),
  };

  it('renders post batch modal', () => {
    render(<ModalPostBatch {...defaultProps} />);
    expect(screen.getByTestId('modal')).toBeInTheDocument();
  });

  it('does not prompt reconnect when a connected Instagram credential has access token expiry', async () => {
    const ingredient = createIngredientFixture({ id: 'ingredient-1' });

    const credentials = [
      {
        accessTokenExpiry: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        externalHandle: 'insta-handle',
        id: 'credential-1',
        isConnected: true,
        platform: CredentialPlatform.INSTAGRAM,
      } as unknown as ICredential,
    ];

    render(
      <ModalPostBatch
        {...defaultProps}
        ingredient={ingredient}
        credentials={credentials}
      />,
    );

    expect(
      await screen.findByText('Shared title, caption and time'),
    ).toBeVisible();
    expect(screen.queryByText('Reconnect Accounts')).not.toBeInTheDocument();
  });

  it('accepts a connected Instagram system-user token with no expiry', async () => {
    render(
      <ModalPostBatch
        {...defaultProps}
        ingredient={createIngredientFixture({ id: 'meta-video' })}
        credentials={[
          {
            accessTokenExpiry: null,
            id: 'meta-account',
            isConnected: true,
            platform: CredentialPlatform.INSTAGRAM,
          } as ICredential,
        ]}
      />,
    );

    expect(
      await screen.findByText('Shared title, caption and time'),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Reconnect Account' }),
    ).not.toBeInTheDocument();
  });

  it('omits disconnected accounts while keeping the connected account selectable', async () => {
    render(
      <ModalPostBatch
        {...defaultProps}
        ingredient={createIngredientFixture({
          category: IngredientCategory.VIDEO,
          id: 'video',
        })}
        credentials={['removed', 'active'].map(
          (id) =>
            ({
              id,
              externalHandle: id,
              isConnected: id === 'active',
              platform: CredentialPlatform.INSTAGRAM,
              accessTokenExpiry: null,
            }) as ICredential,
        )}
      />,
    );
    expect(
      await screen.findByRole('switch', { name: /Publish to @active/ }),
    ).toBeChecked();
    expect(screen.queryByText('@removed')).toBeNull();
    expect(screen.queryByRole('button', { name: /Reconnect/ })).toBeNull();
  });

  it.each([
    ['unknown Instagram expiry', CredentialPlatform.INSTAGRAM, undefined, true],
    ['invalid Instagram expiry', CredentialPlatform.INSTAGRAM, 'invalid', true],
    [
      'expired Instagram token',
      CredentialPlatform.INSTAGRAM,
      '2000-01-01T00:00:00Z',
      true,
    ],
    ['missing TikTok expiry', CredentialPlatform.TIKTOK, null, true],
  ])(
    'requires reconnection for %s',
    async (_label, platform, accessTokenExpiry, isConnected) => {
      render(
        <ModalPostBatch
          {...defaultProps}
          ingredient={createIngredientFixture({
            category: IngredientCategory.VIDEO,
            id: 'invalid-video',
          })}
          credentials={[
            {
              accessTokenExpiry,
              id: 'invalid-account',
              isConnected,
              platform,
            } as ICredential,
          ]}
        />,
      );

      expect(
        await screen.findByRole('button', {
          name: /^Reconnect /,
        }),
      ).toBeVisible();
      expect(screen.getByRole('button', { name: /^Schedule/ })).toBeDisabled();
    },
  );

  it('refreshes only expired accounts on channels the dialog can publish to', async () => {
    const expired = '2000-01-01T00:00:00Z';
    render(
      <ModalPostBatch
        {...defaultProps}
        ingredient={createIngredientFixture({
          category: IngredientCategory.VIDEO,
          id: 'refresh-video',
        })}
        credentials={(
          [
            // Channels with no token to refresh carry no expiry.
            [CredentialPlatform.GENFEED, null],
            [CredentialPlatform.DISCORD, null],
            [CredentialPlatform.WORDPRESS, null],
            [CredentialPlatform.LINKEDIN, expired],
            [CredentialPlatform.TIKTOK, expired],
          ] as const
        ).map(
          ([platform, accessTokenExpiry]) =>
            ({
              accessTokenExpiry,
              id: platform,
              isConnected: true,
              platform,
            }) as ICredential,
        )}
      />,
    );

    await waitFor(() =>
      expect(refreshedCredentialIds).toContain(CredentialPlatform.TIKTOK),
    );
    expect(refreshedCredentialIds).toEqual([CredentialPlatform.TIKTOK]);
  });

  it('shows the asset, its details and its channels on one screen', async () => {
    const ingredient = {
      category: IngredientCategory.VIDEO,
      id: 'ingredient-2',
      metadataLabel: 'Launch walkthrough',
    } as unknown as IIngredient;
    const credentials = [
      {
        accessTokenExpiry: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        externalHandle: 'genfeed',
        id: 'credential-2',
        isConnected: true,
        platform: CredentialPlatform.TIKTOK,
      } as unknown as ICredential,
    ];

    render(
      <ModalPostBatch
        {...defaultProps}
        ingredient={ingredient}
        credentials={credentials}
      />,
    );

    expect(await screen.findByText('Launch walkthrough')).toBeVisible();
    expect(screen.getByText('Shared title, caption and time')).toBeVisible();
    expect(screen.getByRole('list', { name: 'Channels' })).toBeVisible();
    expect(
      screen.getByRole('switch', { name: 'Publish to @genfeed' }),
    ).toBeChecked();
    expect(screen.getByRole('button', { name: /^Schedule/ })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: /^Next/ }),
    ).not.toBeInTheDocument();

    expect(screen.queryByRole('radio', { name: 'Preview' })).toBeNull();
  });
  it('paints the cached organization timezone at once when reopened', async () => {
    const ingredient = {
      category: IngredientCategory.IMAGE,
      id: 'ingredient-3',
    } as unknown as IIngredient;
    const credentials = [
      {
        accessTokenExpiry: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        externalHandle: 'insta-handle',
        id: 'credential-3',
        isConnected: true,
        platform: CredentialPlatform.INSTAGRAM,
      } as unknown as ICredential,
    ];
    const client = createTestQueryClient();
    const firstOpen = renderView(
      <ModalPostBatch
        {...defaultProps}
        ingredient={ingredient}
        credentials={credentials}
      />,
      { wrapper: queryClientWrapper(client) },
    );
    expect(
      await screen.findByText('Organization timezone: Europe/Paris'),
    ).toBeVisible();
    firstOpen.unmount();

    mockGetSettings.mockImplementationOnce(() => new Promise(() => {}));
    renderView(
      <ModalPostBatch
        {...defaultProps}
        ingredient={ingredient}
        credentials={credentials}
      />,
      { wrapper: queryClientWrapper(client) },
    );

    expect(
      screen.getByText('Organization timezone: Europe/Paris'),
    ).toBeVisible();
  });

  it('keeps an asset that is opened right after the dialog closes', async () => {
    vi.useFakeTimers();
    const onClosed = vi.fn();
    render(<PublishHost onClosed={onClosed} />);

    fireEvent.click(screen.getByRole('button', { name: 'Publish first' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Publishing: nothing')).toBeInTheDocument();
    expect(onClosed).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Publish second' }));
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(screen.getByText('Publishing: second')).toBeInTheDocument();
    expect(onClosed).toHaveBeenCalledOnce();
  });

  it('starts the selected provider directly for both missing and expired channels', async () => {
    const ingredient = {
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    } as unknown as IIngredient;
    const expiredCredential = {
      accessTokenExpiry: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      externalHandle: 'insta-handle',
      externalId: 'external-1',
      id: 'credential-1',
      isConnected: true,
      platform: CredentialPlatform.INSTAGRAM,
    } as unknown as ICredential;

    render(
      <ModalPostBatch
        {...defaultProps}
        ingredient={ingredient}
        credentials={[expiredCredential]}
      />,
    );

    await userEvent.click(
      await screen.findByRole('button', { name: 'Reconnect @insta-handle' }),
    );
    expect(startOAuth).toHaveBeenCalledWith(CredentialPlatform.INSTAGRAM, {
      credentialId: 'credential-1',
    });
    expect(
      screen.queryByRole('button', { name: /^Connect/ }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["Yes, it's made for kids", { madeForKids: true }],
    ["No, it's not made for kids", { madeForKids: false }],
    [null, {}],
  ])(
    'schedules a YouTube video declaring only the answer %s',
    async (answer, declared) => {
      createPost.mockClear();
      render(
        <ModalPostBatch
          {...defaultProps}
          ingredient={createIngredientFixture({
            category: IngredientCategory.VIDEO,
            id: 'yt-video',
          })}
          credentials={[
            {
              accessTokenExpiry: new Date(
                Date.now() + 60 * 60 * 1000,
              ).toISOString(),
              externalHandle: 'acme',
              id: 'yt-account',
              isConnected: true,
              platform: CredentialPlatform.YOUTUBE,
            } as unknown as ICredential,
          ]}
        />,
      );

      const yes = await screen.findByRole('radio', {
        name: "Yes, it's made for kids",
      });
      expect(yes).not.toBeChecked();
      if (answer) {
        fireEvent.click(screen.getByRole('radio', { name: answer }));
      }
      // A channel needs a title and caption before Schedule opens up.
      fireEvent.click(screen.getByRole('button', { name: /edit/i }));
      fireEvent.change(screen.getByPlaceholderText('Enter title'), {
        target: { value: 'Teaser' },
      });
      fireEvent.change(screen.getByPlaceholderText('Enter description'), {
        target: { value: 'Watch this' },
      });
      fireEvent.click(screen.getByRole('button', { name: /^Schedule/ }));

      await waitFor(() =>
        expect(createPost).toHaveBeenCalledWith(
          expect.objectContaining({
            targetSettings: { privacyStatus: expect.any(String), ...declared },
          }),
        ),
      );
    },
  );
});
