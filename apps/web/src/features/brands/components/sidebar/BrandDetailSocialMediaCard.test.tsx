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
import { DialogWindow } from '@ui/primitives/dialog';
import { type ReactElement, type ReactNode, useState } from 'react';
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
const postConnectWithApiKey = vi.fn(async () => {});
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
    postConnectWithApiKey = postConnectWithApiKey;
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

/** Opens Connect account, in place of the empty table. */
const openConnect = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Connect account' }));

/** Like the chat's dialog host: closing the list removes everything. */
function ConnectHost() {
  const [isOpen, setIsOpen] = useState(true);
  return isOpen ? (
    <BrandDetailSocialMediaCard
      brandId="brand-1"
      connections={[]}
      isConnectAccountModalOpen
      onConnectAccountModalOpenChange={setIsOpen}
      variant="dialog"
    />
  ) : null;
}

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
      render(<BrandDetailSocialMediaCard brandId="brand-1" connections={[]} />);

      openConnect();

      expect(
        screen.queryByRole('button', { name: /^Threads/ }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^X/ })).toBeInTheDocument();
      expect(postConnect).not.toHaveBeenCalled();
    },
  );

  it('starts one available Threads action through the canonical service path', async () => {
    render(<BrandDetailSocialMediaCard brandId="brand-1" connections={[]} />);

    openConnect();
    fireEvent.click(screen.getByRole('button', { name: /^Threads/ }));

    await waitFor(() => {
      expect(servicesPlatform).toHaveBeenCalledWith('threads');
      expect(postConnect).toHaveBeenCalledOnce();
      expect(postConnect).toHaveBeenCalledWith({ brandId: 'brand-1' });
    });
  });

  it('groups connect platforms by category', () => {
    render(<BrandDetailSocialMediaCard brandId="brand-1" connections={[]} />);

    openConnect();

    expect(screen.getByText('Social networks')).toBeInTheDocument();
    expect(screen.getByText('Video')).toBeInTheDocument();
    expect(screen.getByText('Advertising')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^X/ })).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: /youtube/i }).length,
    ).toBeGreaterThan(0);
  });

  it('renders the accounts table with a Connect account action', () => {
    render(<BrandDetailSocialMediaCard brandId="brand-1" connections={[]} />);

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

  it('reconnects the open account from its health section', async () => {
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
      />,
    );

    openAccountSettings('Genfeed');
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Health' })).getByRole(
        'button',
        { name: 'Reconnect' },
      ),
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
      />,
    );

    openAccountSettings('Genfeed');

    // The account opens as a page in place of the table, not a dialog.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('account-settings-page')).toBeInTheDocument();
    expect(screen.getByTestId('posting-times-editor')).toHaveTextContent(
      'credential-1',
    );
    // Every section shows at once, on one page.
    for (const name of ['Posting times', 'Import', 'Health']) {
      expect(screen.getByRole('region', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('radio')).toBeNull();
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
      />,
    );

    openAccountSettings('Sample Person');

    const page = within(screen.getByTestId('account-settings-page'));
    expect(page.getByText(/shared no Page with this login/)).toBeVisible();
    expect(page.getByRole('button', { name: 'Reconnect' })).toBeEnabled();
    expect(page.queryByTestId('posting-times-editor')).toBeNull();
  });

  it('starts authorization as soon as a platform is chosen', async () => {
    render(<BrandDetailSocialMediaCard brandId="brand-1" connections={[]} />);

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

  it('goes from the table to the platforms, to a key form, and back one at a time', async () => {
    render(
      <DialogWindow backLabel="Back">
        <BrandDetailSocialMediaCard brandId="brand-1" connections={[]} />
      </DialogWindow>,
    );

    openConnect();
    expect(
      screen.getByRole('region', { name: 'Connect account' }),
    ).toBeVisible();
    expect(screen.getByTestId('dialog-window-page')).toHaveAttribute('inert');

    fireEvent.click(screen.getByText('Ghost'));
    expect(screen.getByRole('region', { name: 'Connect Ghost' })).toBeVisible();
    expect(postConnect).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('region', { name: 'Connect Ghost' })).toBeNull();
    expect(
      screen.getByRole('region', { name: 'Connect account' }),
    ).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.getByTestId('dialog-window-page')).not.toHaveAttribute(
      'inert',
    );
  });

  it('keeps the key form open when Connect account runs on its own', () => {
    render(<ConnectHost />);

    fireEvent.click(screen.getByText('Ghost'));

    expect(
      screen.getByRole('dialog', { name: 'Connect Ghost' }),
    ).toBeInTheDocument();
  });

  it.each([
    ['closes once the account is connected', false],
    ['stays open when a key form left earlier connects', true],
  ])('%s, run on its own', async (_name, hasMovedOn) => {
    const user = userEvent.setup();
    let connect = () => {};
    postConnectWithApiKey.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          connect = resolve;
        }),
    );
    render(<ConnectHost />);
    await user.click(screen.getByText('Ghost'));
    await user.type(screen.getByLabelText(/Site URL/), 'https://blog.test');
    await user.type(screen.getByLabelText(/Admin API key/), 'abc:def');
    await user.click(screen.getByRole('button', { name: 'Connect Ghost' }));
    await waitFor(() => expect(postConnectWithApiKey).toHaveBeenCalledOnce());

    if (hasMovedOn) {
      await user.keyboard('{Escape}');
      await user.click(await screen.findByText('dev.to'));
    }
    await act(async () => connect());

    if (hasMovedOn) {
      expect(screen.getByRole('dialog', { name: /dev\.to/i })).toBeVisible();
    } else {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }
  });

  it('offers Fanvue under Creator in the connect modal and omits unavailable X Ads', () => {
    render(<BrandDetailSocialMediaCard brandId="brand-1" connections={[]} />);

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Connect account' })[0],
    );

    expect(screen.getByText('Creator')).toBeInTheDocument();
    expect(screen.getByText('Fanvue')).toBeInTheDocument();
    expect(screen.queryByText('X Ads')).not.toBeInTheDocument();
  });

  it('opens the Ghost key form instead of an OAuth redirect when Ghost is chosen', () => {
    render(<BrandDetailSocialMediaCard brandId="brand-1" connections={[]} />);

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Connect account' })[0],
    );
    fireEvent.click(screen.getByText('Ghost'));

    expect(postConnect).not.toHaveBeenCalled();
    expect(
      screen.getByRole('dialog', { name: 'Connect Ghost' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Site URL/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Admin API key/)).toBeInTheDocument();
  });

  it('starts oauth directly from the sidebar and returns to the given page', async () => {
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[]}
        historyImportReturnTo="/org/brand/agent?settings=brand%2Faccounts"
      />,
    );

    openConnect();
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
        '/org/brand/agent?settings=brand%2Faccounts',
      );
    });
  });

  it('exposes the Google Ads integration with its API route key', async () => {
    render(<BrandDetailSocialMediaCard brandId="brand-1" connections={[]} />);

    openConnect();
    fireEvent.click(screen.getByRole('button', { name: /google ads/i }));

    await waitFor(() => {
      expect(servicesPlatform).toHaveBeenCalledWith('google-ads');
      expect(postConnect).toHaveBeenCalledWith({ brandId: 'brand-1' });
    });
  });

  it('starts Fanvue OAuth through the existing brand-scoped service route', async () => {
    render(<BrandDetailSocialMediaCard brandId="brand-1" connections={[]} />);

    openConnect();
    fireEvent.click(screen.getByRole('button', { name: /^Fanvue/ }));

    await waitFor(() => {
      expect(servicesPlatform).toHaveBeenCalledWith('fanvue');
      expect(postConnect).toHaveBeenCalledWith({ brandId: 'brand-1' });
    });
  });

  it('keeps the health of an account on a platform without a warm-up plan', () => {
    listBrandAccountHealth.mockResolvedValueOnce([]);
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            accountHealth: {
              ...warmingAccountHealth,
              platform: CredentialPlatform.THREADS,
            },
            credentialId: 'credential-1',
            externalId: 'ext-1',
            isConnected: true,
            name: 'Genfeed',
            platform: CredentialPlatform.THREADS,
          },
        ]}
      />,
    );

    openAccountSettings('Genfeed');

    const health = within(screen.getByRole('region', { name: 'Health' }));
    expect(health.getByText('Score 56')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Import' })).toBeNull();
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
      />,
    );

    openAccountSettings('genfeed');
    const health = within(screen.getByRole('region', { name: 'Health' }));
    expect(health.getByText('Warming')).toBeInTheDocument();
    expect(health.getByText('Score 56')).toBeInTheDocument();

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
        onRefresh={onRefresh}
      />,
    );

    openAccountSettings('Genfeed Labs');
    await requestDisconnect(user);

    // The confirmation has to say the other account survives — that is the
    // whole difference from the old one-account-per-platform behaviour.
    expect(
      screen.getByText(/other accounts on (x|twitter)\b.* are untouched/i),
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

  it('warns that disconnecting YouTube revokes access and deletes stored data', async () => {
    const user = userEvent.setup();

    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={[
          {
            credentialId: 'credential-youtube',
            handle: 'genfeed',
            name: 'Genfeed',
            platform: CredentialPlatform.YOUTUBE,
          },
        ]}
      />,
    );

    openAccountSettings('Genfeed');
    await requestDisconnect(user);

    const warning = screen.getByText(/google access is revoked/i);
    expect(warning).toHaveTextContent(
      'analytics, comments and imported videos are deleted after 6 days unless you reconnect it',
    );
    expect(warning).toHaveTextContent(
      'Posts, replies and likes sent from Genfeed stay, with their YouTube links',
    );
    expect(warning).toHaveTextContent(
      'other accounts on YouTube are untouched',
    );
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

  it('says when disconnecting YouTube leaves access at Google', async () => {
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
            platform: CredentialPlatform.YOUTUBE,
          },
        ]}
      />,
    );
    openAccountSettings('Genfeed');
    screen.getByRole('button', { name: 'More actions' }).focus();
    await user.keyboard('{Enter}');
    await user.click(
      await screen.findByRole('menuitem', { name: 'Disconnect' }),
    );

    expect(
      screen.getByText(
        /Google access is revoked shortly after.*still connected elsewhere in Genfeed, access at Google stays\./,
      ),
    ).toBeInTheDocument();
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
    render(
      <BrandDetailSocialMediaCard
        brandId="brand-1"
        connections={connections}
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
  });
});
