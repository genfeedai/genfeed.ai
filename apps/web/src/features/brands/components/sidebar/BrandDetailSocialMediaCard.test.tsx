import {
  queryClientWrapper,
  TEST_VIEWER,
} from '@app-tests/query-client.harness';
import { CredentialPlatform } from '@genfeedai/contracts';
import { resolveOAuthConnectPlatformCatalog } from '@genfeedai/helpers/oauth/oauth-connect-platforms';
import {
  act,
  fireEvent,
  render as renderBare,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandDetailSocialMediaCard from '@/features/brands/components/sidebar/BrandDetailSocialMediaCard';
import { SettingsModalTrailProvider } from '@/features/settings/modal/settings-modal-trail.context';

const warmupConnection = vi.hoisted(() => ({ isConnected: true }));
const useOAuthConnectPlatforms = vi.hoisted(() => vi.fn());
const refreshBrands = vi.hoisted(() => vi.fn(async () => undefined));
const scheduleHistoryImport = vi.fn();
const viewer = vi.hoisted(() => ({ role: 'owner' }));

vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => viewer.role,
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    getPublishingContext: () => new Promise(() => {}),
    scheduleHistoryImport,
  }),
}));

vi.mock(
  '@contexts/user/brand-context/brand-context',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@contexts/user/brand-context/brand-context')
      >();
    return {
      ...actual,
      useBrand: () => ({ ...actual.useBrand(), refreshBrands }),
    };
  },
);

vi.mock(
  '@hooks/auth/use-oauth-connect-platforms/use-oauth-connect-platforms',
  () => ({ useOAuthConnectPlatforms }),
);

const getToken = vi.fn(async () => 'token-123');
const postConnect = vi.fn(async () => ({
  url: 'https://oauth.example/connect',
}));
const servicesPlatform = vi.fn();
const warmingAccountHealth = {
  assessedAt: '2026-06-30T10:00:00.000Z',
  credentialId: 'credential-1',
  label: 'X Account',
  platform: CredentialPlatform.TWITTER,
  riskLevel: 'medium' as const,
  score: 56,
  signals: {
    connectedDays: 1,
    profileSignals: 2,
    publishedPosts: 0,
    recentFailures: 0,
  },
  state: 'warming' as const,
  thresholds: {
    maxRecentFailures: 0,
    minConnectedDays: 10,
    minProfileSignals: 2,
    minPublishedPosts: 4,
  },
};
const listBrandAccountHealth = vi.fn(async () => [warmingAccountHealth]);
vi.mock('@genfeedai/auth-client/react', () => ({
  useAuth: () => ({
    getToken,
  }),
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: vi.fn(async (getTokenFn: () => Promise<string>) =>
    getTokenFn(),
  ),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    ...TEST_VIEWER,
    getToken,
  }),
}));

vi.mock('@services/external/services.service', () => ({
  ServicesService: class {
    constructor(platform: string) {
      servicesPlatform(platform);
    }

    postConnect = postConnect;
  },
}));

const deleteCredential = vi.fn(
  async (_credentialId: string): Promise<{ id: string }> => ({
    id: 'credential-1',
  }),
);

vi.mock('@services/organization/credentials.service', () => ({
  CredentialsService: {
    getInstance: () => ({
      delete: deleteCredential,
      listBrandAccountHealth,
      listPostingTimes: vi.fn(async () => []),
    }),
  },
}));

vi.mock(
  '@/features/brands/components/sidebar/CredentialPostingTimesEditor',
  () => ({
    default: ({ credentialId }: { credentialId: string }) => (
      <div data-testid="posting-times-editor">{credentialId}</div>
    ),
  }),
);

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock(
  '@/features/brands/hooks/use-social-warmup-enrollment/use-social-warmup-enrollment',
  () => ({
    useSocialWarmupEnrollment: () => ({
      completeItem: vi.fn(),
      data: {
        blueprintId: 'social-warmup.twitter',
        blueprintVersion: 1,
        completedItemIds: [],
        credentialId: 'credential-1',
        currentPhaseId: 'profile-and-topic-consumption',
        hasPartialScopes: false,
        id: 'enrollment-1',
        isCredentialConnected: warmupConnection.isConnected,
        signals: [],
        startedAt: '2026-08-08T10:00:00.000Z',
      },
      enroll: vi.fn(),
      error: null,
      isLoading: false,
      refresh: vi.fn(),
      reopenItem: vi.fn(),
    }),
  }),
);

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: vi.fn(),
  },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: vi.fn(),
      success: vi.fn(),
    }),
  },
}));

vi.mock('@ui/card/Card', () => ({
  __esModule: true,
  default: ({
    actions,
    children,
    description,
    headerAction,
    icon,
    label,
  }: {
    actions?: ReactNode;
    children: ReactNode;
    description?: ReactNode;
    headerAction?: ReactNode;
    icon?: ReactNode;
    label?: ReactNode;
  }) => (
    <div data-testid="social-card">
      {icon}
      {label ? <h3>{label}</h3> : null}
      {description ? <p>{description}</p> : null}
      {headerAction}
      {children}
      {actions}
    </div>
  ),
}));

const openSpy = vi.fn();
const render = (ui: ReactElement) =>
  renderBare(ui, { wrapper: queryClientWrapper() });

/** Opens a row of the accounts table. */
const openRow = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name: `Details for ${name}` }));

/** Opens an account's own page, in place of the table. */
const openAccountSettings = (name: string) => {
  openRow(name);
  fireEvent.click(screen.getByRole('button', { name: 'Account settings' }));
};

/** Asks to disconnect the account whose page is open. */
const requestDisconnect = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'More actions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Disconnect' }));
};
Object.defineProperty(window, 'open', {
  value: openSpy,
  writable: true,
});

describe('BrandDetailSocialMediaCard', () => {
  beforeEach(() => {
    warmupConnection.isConnected = true;
    viewer.role = 'owner';
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/');
    scheduleHistoryImport.mockResolvedValue({ status: 'scheduled' });
    useOAuthConnectPlatforms.mockReturnValue(
      resolveOAuthConnectPlatformCatalog({ threads: 'available' }),
    );
  });

  it.each(['unknown', 'unavailable'] as const)(
    'does not offer Threads when readiness is %s',
    (readiness) => {
      useOAuthConnectPlatforms.mockReturnValue(
        resolveOAuthConnectPlatformCatalog({ threads: readiness }),
      );
      render(
        <BrandDetailSocialMediaCard
          brandId="brand-1"
          connections={[]}
          connectedPlatformsCount={0}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

      expect(
        screen.queryByRole('button', { name: 'Threads' }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'X' })).toBeInTheDocument();
      expect(postConnect).not.toHaveBeenCalled();
    },
  );

  it('starts one available Threads action through the canonical service path', async () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Threads' }));

    await waitFor(() => {
      expect(servicesPlatform).toHaveBeenCalledWith('threads');
      expect(postConnect).toHaveBeenCalledOnce();
      expect(postConnect).toHaveBeenCalledWith({ brandId: 'brand-1' });
    });
  });

  it('renders the social media card shell', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Accounts' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/connect accounts to display them here/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No social accounts connected yet.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument();
  });

  it('groups connect platforms by category in the dialog', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(screen.getByText('Social networks')).toBeInTheDocument();
    expect(screen.getByText('Video')).toBeInTheDocument();
    expect(screen.getByText('Advertising')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^X/ })).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: /youtube/i }).length,
    ).toBeGreaterThan(0);
  });

  it('renders the accounts table on the page variant with a Connect account action', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
        variant="page"
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Connect' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Manage' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Connect account' }).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('No accounts connected yet')).toBeInTheDocument();
  });

  it('gates the compact card Manage/Connect label and empty state on connected count, not visible rows', () => {
    // Regression for `hasConnectedAccounts` vs `hasVisibleConnections`: a
    // lapsed-but-identified credential is a visible row (so the Manage
    // dialog can still show it for reconnect/disconnect) but is not a
    // connected account — the at-a-glance button and empty-state copy must
    // read "Connect" / "No social accounts connected yet." exactly as if
    // nothing were connected, not "Manage" with an empty grid.
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            // THREADS has no warm-up blueprint, so this connection can't
            // become the card's default `selectedConnection` and pull its
            // name into the (unrelated) warm-up program panel — that panel
            // is independent of hasConnectedAccounts and would otherwise
            // make the "not rendered" assertion below a false negative.
            credentialId: 'credential-lapsed',
            externalId: 'ext-1',
            isConnected: false,
            name: 'Lapsed Account',
            platform: CredentialPlatform.THREADS,
          },
        ]}
        connectedPlatformsCount={0}
      />,
    );

    expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Manage' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('No social accounts connected yet.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Lapsed Account')).not.toBeInTheDocument();
  });

  it('says which account needs reconnecting on the page variant', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            externalId: 'ext-1',
            handle: 'genfeed',
            isConnected: true,
            name: 'Genfeed',
            platform: CredentialPlatform.INSTAGRAM,
          },
          {
            credentialId: 'credential-2',
            isConnected: false,
            name: 'Broken TikTok',
            platform: CredentialPlatform.TIKTOK,
          },
        ]}
        connectedPlatformsCount={1}
        variant="page"
      />,
    );

    expect(
      screen.getByText('2 accounts, 1 needs attention'),
    ).toBeInTheDocument();
    const brokenRow = screen
      .getAllByRole('row')
      .find((row) => row.textContent?.includes('Broken TikTok'));
    expect(
      within(brokenRow as HTMLElement).getByText('Reconnect'),
    ).toBeInTheDocument();
    openRow('Broken TikTok');
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled();
  });

  it('clears the old permission warning when the same account reconnects', async () => {
    const limited = {
      ...warmingAccountHealth,
      reconnect: {
        credentialId: 'credential-1',
        isAvailable: true,
        reason: 'partial_scopes' as const,
      },
    };
    listBrandAccountHealth.mockResolvedValueOnce([limited]);
    const page = (accessTokenExpiry: string) => (
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            accessTokenExpiry,
            credentialId: 'credential-1',
            externalId: 'ext-1',
            isConnected: true,
            platform: CredentialPlatform.TWITTER,
          },
        ]}
        connectedPlatformsCount={1}
        variant="page"
      />
    );

    const { rerender } = render(page('2098-01-01T00:00:00.000Z'));
    expect(await screen.findByText('Reconnect')).toBeInTheDocument();

    rerender(page('2099-01-01T00:00:00.000Z'));
    expect(await screen.findByText('Checking')).toBeInTheDocument();
    expect(screen.queryByText('Reconnect')).not.toBeInTheDocument();
  });

  it('still fetches account health when the only connection is connected but needs reconnecting', async () => {
    // Regression: the health fetch used to gate on `connectedPlatformsCount
    // === 0`, and that count is status-derived — so a connected credential
    // with an expired token (or an identity-less legacy row) reads 0
    // connected even though it is a visible row. That is exactly the case
    // where fetched health would explain the breakage, so the fetch must
    // key off there being any visible connection, not the connected count.
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            accessTokenExpiry: '2020-01-01T00:00:00.000Z',
            credentialId: 'credential-1',
            externalId: 'ext-1',
            isConnected: true,
            platform: CredentialPlatform.TWITTER,
          },
        ]}
        connectedPlatformsCount={0}
        variant="page"
      />,
    );

    await waitFor(() => {
      expect(listBrandAccountHealth).toHaveBeenCalledWith('brand-1');
    });
  });

  it('sends the credentialId in the connect body when reconnecting an account', async () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            isConnected: false,
            name: 'Genfeed',
            platform: CredentialPlatform.TWITTER,
          },
        ]}
        connectedPlatformsCount={0}
        variant="page"
      />,
    );

    openRow('Genfeed');
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));

    await waitFor(() => {
      expect(servicesPlatform).toHaveBeenCalledWith('twitter');
      expect(postConnect).toHaveBeenCalledWith({
        brandId: 'brand-1',
        credentialId: 'credential-1',
      });
    });
  });

  it('targets the selected credential from the warm-up reconnect action', async () => {
    warmupConnection.isConnected = false;
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            isConnected: false,
            name: 'Genfeed',
            platform: CredentialPlatform.TWITTER,
          },
        ]}
        connectedPlatformsCount={0}
        variant="compact"
      />,
    );

    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Reconnect' }))[0],
    );

    await waitFor(() => {
      expect(servicesPlatform).toHaveBeenCalledWith('twitter');
      expect(postConnect).toHaveBeenCalledWith({
        brandId: 'brand-1',
        credentialId: 'credential-1',
      });
    });
  });

  it('opens account settings on posting times from the accounts table', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            externalId: 'ext-1',
            handle: 'genfeed',
            isConnected: true,
            name: 'Genfeed',
            platform: CredentialPlatform.INSTAGRAM,
          },
        ]}
        connectedPlatformsCount={1}
        variant="page"
      />,
    );

    openAccountSettings('Genfeed');

    // The account opens as a page in place of the table, not a dialog.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('account-settings-page')).toBeInTheDocument();
    expect(screen.getByTestId('posting-times-editor')).toHaveTextContent(
      'credential-1',
    );
    expect(screen.getByRole('radio', { name: 'Import' })).toBeInTheDocument();
  });

  it('shows no channel settings for an ads-only login that needs reconnecting', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            externalId: null,
            isConnected: false,
            name: 'Sample Person',
            platform: CredentialPlatform.FACEBOOK,
          },
        ]}
        connectedPlatformsCount={0}
        variant="page"
      />,
    );

    openAccountSettings('Sample Person');

    const page = within(screen.getByTestId('account-settings-page'));
    expect(page.getByText(/shared no Page with this login/)).toBeVisible();
    expect(page.getByRole('button', { name: 'Reconnect' })).toBeEnabled();
    expect(page.queryByTestId('posting-times-editor')).toBeNull();
  });

  it('shows no section tabs for an account with posting times only', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            externalId: 'ext-1',
            isConnected: true,
            name: 'Genfeed',
            platform: CredentialPlatform.FACEBOOK,
          },
        ]}
        connectedPlatformsCount={1}
        variant="page"
      />,
    );

    openAccountSettings('Genfeed');

    expect(screen.getByTestId('posting-times-editor')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Import' })).toBeNull();
  });

  it('starts authorization as soon as a platform is chosen', async () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
        variant="page"
      />,
    );

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Connect account' })[0],
    );
    fireEvent.click(screen.getByText('Instagram'));

    expect(
      screen.queryByText('Import existing posts?'),
    ).not.toBeInTheDocument();

    await waitFor(() => {
      expect(postConnect).toHaveBeenCalledWith({
        brandId: 'brand-1',
        isHistoryImportRequested: false,
      });
      expect(openSpy).toHaveBeenCalledWith(
        'https://oauth.example/connect',
        '_self',
      );
    });
  });

  it.each([
    {
      choice: 'Import posts',
      scheduledImports: [['verified-account', 'brand-1']],
    },
    { choice: 'Skip', scheduledImports: [] },
  ])(
    'allows $choice from the verified account page without blocking account settings',
    async ({ choice, scheduledImports }) => {
      window.history.replaceState(
        null,
        '',
        '/?historyImportCredentialId=verified-account',
      );
      render(
        <BrandDetailSocialMediaCard
          brandId="brand-1"
          connections={[
            {
              credentialId: 'verified-account',
              externalId: 'channel-1',
              isConnected: true,
              name: 'Genfeed Studio',
              platform: CredentialPlatform.YOUTUBE,
            },
          ]}
          connectedPlatformsCount={1}
          variant="page"
        />,
      );

      const offer = screen.getByText(/posts from Genfeed Studio/);
      expect(offer).toBeVisible();
      // The offer and the accounts table share a stack with a gap, so they
      // never touch.
      const stack = screen.getByRole('table').closest('.gap-4');
      expect(stack).toContainElement(offer);
      openRow('Genfeed Studio');
      expect(
        screen.getByRole('button', { name: 'Account settings' }),
      ).toBeEnabled();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(scheduleHistoryImport).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: choice }));

      await waitFor(() => expect(window.location.search).toBe(''));
      expect(scheduleHistoryImport.mock.calls).toEqual(scheduledImports);
    },
  );

  it('shows Connect account in place of the table when the page header opens it', () => {
    const onConnectAccountModalOpenChange = vi.fn();
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
        isConnectAccountModalOpen
        onConnectAccountModalOpenChange={onConnectAccountModalOpenChange}
        variant="page"
      />,
    );

    expect(screen.getByText('Instagram')).toBeInTheDocument();
    expect(screen.getByTestId('connect-account-page')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('table', { name: 'Connected accounts' }),
    ).not.toBeInTheDocument();
  });

  it('offers Fanvue under Creator in the connect modal and omits unavailable X Ads', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
        variant="page"
      />,
    );

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Connect account' })[0],
    );

    expect(screen.getByText('Creator')).toBeInTheDocument();
    expect(screen.getByText('Fanvue')).toBeInTheDocument();
    expect(screen.queryByText('X Ads')).not.toBeInTheDocument();
  });

  it('opens the Ghost key form instead of an OAuth redirect when Ghost is chosen', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
        variant="page"
      />,
    );

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Connect account' })[0],
    );
    fireEvent.click(screen.getByText('Ghost'));

    expect(postConnect).not.toHaveBeenCalled();
    expect(
      screen.getByRole('region', { name: 'Connect Ghost' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Site URL/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Admin API key/)).toBeInTheDocument();
  });

  it('renders connected social links', async () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            avatarUrl: 'https://cdn.example.com/genfeed.jpg',
            credentialId: 'credential-1',
            externalId: 'ext-1',
            handle: 'genfeed',
            name: 'Genfeed',
            platform: CredentialPlatform.TWITTER,
            url: 'https://x.com/genfeed',
          },
        ]}
        connectedPlatformsCount={1}
      />,
    );

    expect(
      screen.getByRole('link', { name: 'Open Genfeed on twitter' }),
    ).toHaveAttribute('href', 'https://x.com/genfeed');
    // The avatar renders in both the account row and the platform card.
    await screen.findAllByAltText('Genfeed profile picture');
    for (const avatar of screen.getAllByAltText('Genfeed profile picture')) {
      expect(avatar).toHaveAttribute(
        'src',
        'https://cdn.example.com/genfeed.jpg',
      );
    }
    expect(screen.getAllByText('@genfeed').length).toBeGreaterThan(0);
  });

  it('renders an initials fallback when an account has no avatar or profile url', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            externalId: 'ext-1',
            name: 'Acme Studio',
            platform: CredentialPlatform.THREADS,
          },
        ]}
        connectedPlatformsCount={1}
      />,
    );

    expect(screen.getByText('Acme Studio')).toBeInTheDocument();
    expect(screen.getByText('AS')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('renders multiple accounts from the same platform independently', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            externalId: 'ext-1',
            handle: 'genfeed',
            name: 'Genfeed',
            platform: CredentialPlatform.TWITTER,
            url: 'https://x.com/genfeed',
          },
          {
            credentialId: 'credential-2',
            externalId: 'ext-2',
            handle: 'genfeedlabs',
            name: 'Genfeed Labs',
            platform: CredentialPlatform.TWITTER,
            url: 'https://x.com/genfeedlabs',
          },
        ]}
        connectedPlatformsCount={2}
      />,
    );

    // Each account name appears in its row and again on the platform card.
    expect(screen.getAllByText('Genfeed').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Genfeed Labs').length).toBeGreaterThan(0);
    expect(
      screen.getByRole('link', { name: 'Open Genfeed on twitter' }),
    ).toHaveAttribute('href', 'https://x.com/genfeed');
    expect(
      screen.getByRole('link', { name: 'Open Genfeed Labs on twitter' }),
    ).toHaveAttribute('href', 'https://x.com/genfeedlabs');
  });

  it('starts oauth directly from the sidebar and returns to the brand profile', async () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
        historyImportReturnTo="/org/brand/settings/profile"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /connect/i }));
    fireEvent.click(screen.getByRole('button', { name: /instagram/i }));

    await waitFor(() => {
      expect(getToken).toHaveBeenCalled();
      expect(postConnect).toHaveBeenCalledWith({
        brandId: 'brand-1',
        isHistoryImportRequested: false,
      });
      expect(openSpy).toHaveBeenCalledWith(
        'https://oauth.example/connect',
        '_self',
      );
      expect(window.sessionStorage.getItem('oauth_return_to')).toBe(
        '/org/brand/settings/profile',
      );
    });
  });

  it('exposes the Google Ads integration with its API route key', async () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /connect/i }));
    fireEvent.click(screen.getByRole('button', { name: /google ads/i }));

    await waitFor(() => {
      expect(servicesPlatform).toHaveBeenCalledWith('google-ads');
      expect(postConnect).toHaveBeenCalledWith({ brandId: 'brand-1' });
    });
  });

  it('starts Fanvue OAuth through the existing brand-scoped service route', async () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        connectedPlatformsCount={0}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /connect/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Fanvue' }));

    await waitFor(() => {
      expect(servicesPlatform).toHaveBeenCalledWith('fanvue');
      expect(postConnect).toHaveBeenCalledWith({ brandId: 'brand-1' });
    });
  });

  it('shows connected links in the compact card and exposes management in a dialog', () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            externalId: 'ext-1',
            handle: 'genfeed',
            platform: CredentialPlatform.TWITTER,
            url: 'https://x.com/genfeed',
          },
        ]}
        connectedPlatformsCount={1}
      />,
    );

    expect(
      screen.getByRole('link', { name: 'Open genfeed on twitter' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /manage/i }));

    expect(
      screen.getByText(/connect channels for this brand/i),
    ).toBeInTheDocument();
  });

  it('renders account health without offering a publishing override', async () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            accountHealth: warmingAccountHealth,
            credentialId: 'credential-1',
            externalId: 'ext-1',
            handle: 'genfeed',
            isConnected: true,
            platform: CredentialPlatform.TWITTER,
            url: 'https://x.com/genfeed',
          },
        ]}
        connectedPlatformsCount={1}
      />,
    );

    expect(await screen.findByText('Account health')).toBeInTheDocument();
    expect(await screen.findByText('Warming')).toBeInTheDocument();
    expect(await screen.findByText(/score 56/i)).toBeInTheDocument();

    expect(
      screen.queryByRole('button', { name: /override/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/on hold/i)).not.toBeInTheDocument();
  });

  it('disconnects a single account and leaves its platform siblings alone', async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();

    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            handle: 'genfeed',
            name: 'Genfeed',
            platform: CredentialPlatform.TWITTER,
          },
          {
            credentialId: 'credential-2',
            handle: 'genfeedlabs',
            name: 'Genfeed Labs',
            platform: CredentialPlatform.TWITTER,
          },
        ]}
        connectedPlatformsCount={2}
        onRefresh={onRefresh}
        variant="page"
      />,
    );

    openAccountSettings('Genfeed Labs');
    await requestDisconnect(user);

    // The confirmation has to say the other account survives — that is the
    // whole difference from the old one-account-per-platform behaviour.
    expect(
      screen.getByText(/other accounts on twitter are untouched/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));

    await waitFor(() => {
      expect(deleteCredential).toHaveBeenCalledWith('credential-2');
      expect(onRefresh).toHaveBeenCalled();
      // Brand context embeds credentials in the cached bootstrap, so the
      // agent sidebar would keep the disconnected account without this.
      expect(refreshBrands).toHaveBeenCalled();
    });
  });

  it("keeps another account's page open when an earlier disconnect finishes", async () => {
    const user = userEvent.setup();
    const trail = document.body.appendChild(document.createElement('div'));
    let finishDelete: () => void = () => undefined;
    deleteCredential.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishDelete = () => resolve({ id: 'credential-2' });
        }),
    );

    render(
      <SettingsModalTrailProvider element={trail} sectionLabel="Accounts">
        <BrandDetailSocialMediaCard
          brandId="brand-1"
          connections={[
            {
              credentialId: 'credential-1',
              handle: 'genfeed',
              name: 'Genfeed',
              platform: CredentialPlatform.TWITTER,
            },
            {
              credentialId: 'credential-2',
              handle: 'genfeedlabs',
              name: 'Genfeed Labs',
              platform: CredentialPlatform.TWITTER,
            },
          ]}
          connectedPlatformsCount={2}
          variant="page"
        />
      </SettingsModalTrailProvider>,
    );

    openAccountSettings('Genfeed Labs');
    await requestDisconnect(user);
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() =>
      expect(deleteCredential).toHaveBeenCalledWith('credential-2'),
    );

    // Back to the table while the request runs, then into the other account.
    fireEvent.click(within(trail).getByRole('button', { name: 'Accounts' }));
    openAccountSettings('Genfeed');
    expect(screen.getByTestId('posting-times-editor')).toHaveTextContent(
      'credential-1',
    );

    await act(async () => {
      finishDelete();
    });

    expect(screen.getByTestId('account-settings-page')).toBeInTheDocument();
    expect(screen.getByTestId('posting-times-editor')).toHaveTextContent(
      'credential-1',
    );
    trail.remove();
  });

  it('asks before disconnecting from the account header menu', async () => {
    const user = userEvent.setup();
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            externalId: 'external-1',
            isConnected: true,
            name: 'Genfeed',
            platform: CredentialPlatform.FACEBOOK,
          },
        ]}
        connectedPlatformsCount={1}
        variant="page"
      />,
    );
    openAccountSettings('Genfeed');

    // A healthy account shows neither action until the menu opens.
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();

    screen.getByRole('button', { name: 'More actions' }).focus();
    await user.keyboard('{Enter}');
    await user.click(
      await screen.findByRole('menuitem', { name: 'Disconnect' }),
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      /stops publishing for this brand/,
    );
    expect(deleteCredential).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    for (const name of ['Reconnect', 'Disconnect']) {
      expect(await screen.findByRole('menuitem', { name })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    }
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(deleteCredential).not.toHaveBeenCalled();
  });

  it('shows Reconnect in the header when the account needs reconnecting', async () => {
    const user = userEvent.setup();
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-1',
            externalId: 'external-1',
            isConnected: false,
            name: 'Genfeed',
            platform: CredentialPlatform.FACEBOOK,
          },
        ]}
        connectedPlatformsCount={0}
        variant="page"
      />,
    );
    openAccountSettings('Genfeed');

    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(
      await screen.findByRole('menuitem', { name: 'Disconnect' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Reconnect' })).toBeNull();
  });

  it.each([
    ['owner', true],
    ['admin', true],
    ['editor', false],
    ['creator', false],
    ['analytics', false],
    ['user', false],
  ])('offers disconnect to %s: %s', async (role, isOffered) => {
    const user = userEvent.setup();
    viewer.role = role;
    const connections = [
      {
        credentialId: 'credential-1',
        externalId: 'external-1',
        handle: 'genfeed',
        isConnected: true,
        name: 'Genfeed',
        platform: CredentialPlatform.TWITTER,
      },
    ];
    const page = render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={connections}
        connectedPlatformsCount={1}
        variant="page"
      />,
    );
    openAccountSettings('Genfeed');
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(
      await screen.findByRole('menuitem', { name: 'Reconnect' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: 'Disconnect' }) !== null,
    ).toBe(isOffered);
    page.unmount();

    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={connections}
        connectedPlatformsCount={1}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }));

    expect(
      screen.queryByRole('button', { name: /^Disconnect / }) !== null,
    ).toBe(isOffered);
  });
});
