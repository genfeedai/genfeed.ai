import { CredentialPlatform } from '@genfeedai/contracts';
import type {
  AccountHealthSummary,
  AccountPublishingContext,
} from '@genfeedai/contracts/interfaces';
import type { BrandDetailSocialConnection } from '@genfeedai/props/pages/brand-detail.props';
import type { AccountsTableProps } from '@props/pages/brand-integrations.props';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PageHeaderSlotContext } from '@ui/primitives/page-header-slot.context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AccountsTable from '@/features/brands/components/integrations/AccountsTable';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  copyToClipboard: vi.fn(),
  isFacebookLiveOffered: false,
}));

vi.mock('@genfeedai/contracts/constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/contracts/constants')>()),
  get IS_FACEBOOK_LIVE_OFFERED() {
    return mocks.isFacebookLiveOffered;
  },
}));

vi.mock('@services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: () => ({ copyToClipboard: mocks.copyToClipboard }),
  },
}));

function buildConnection(
  overrides: Partial<BrandDetailSocialConnection> = {},
): BrandDetailSocialConnection {
  return {
    credentialId: 'cred-1',
    externalId: 'ext-1',
    isConnected: true,
    name: 'Account',
    platform: CredentialPlatform.TWITTER,
    ...overrides,
  };
}

function buildContext(
  readiness: Partial<AccountPublishingContext['readiness']> = {},
): AccountPublishingContext {
  return {
    account: {
      id: 'cred-1',
      label: 'Account',
      platform: CredentialPlatform.TWITTER,
    },
    readiness: {
      appReviewStatus: 'pass',
      callbackUrlStatus: 'pass',
      canSchedule: true,
      diagnostics: [],
      isRetryable: false,
      permissionScopeStatus: 'pass',
      providerKey: 'twitter',
      quotaStatus: 'pass',
      state: 'publish_capable',
      tokenFreshness: 'pass',
      ...readiness,
    },
    surface: 'post',
  } as AccountPublishingContext;
}

const LEAKY_DIAGNOSTIC = {
  classification: 'missing_permission_scope',
  code: 'missing_scope',
  correctiveAction: 'Reconnect with publishing permissions.',
  details: { token: 'must-not-render-or-copy' },
  isRetryable: false,
  message: 'Publishing permission is missing. token=must-not-render-or-copy',
  severity: 'error',
} as AccountPublishingContext['readiness']['diagnostics'][number];

function renderTable(props: Partial<AccountsTableProps> = {}) {
  const handlers = {
    onConnectAccount: vi.fn(),
    onGoLive: vi.fn(),
    onOpenSettings: vi.fn(),
    onReconnect: vi.fn(),
  };
  render(
    <AccountsTable
      accountHealth={[]}
      connections={[buildConnection()]}
      readiness={{ contexts: {}, failedCredentialIds: [] }}
      reconnectingCredentialId={null}
      unavailablePlatforms={new Set()}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

const rowOf = (name: string) =>
  within(
    screen
      .getByRole('button', { name: `Details for ${name}` })
      .closest('tr') as HTMLElement,
  );

const openRow = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name: `Details for ${name}` }));

describe('AccountsTable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    mocks.isFacebookLiveOffered = false;
  });

  it('opens the outside profile only from its own link, never from the row', () => {
    renderTable({
      connections: [
        buildConnection({
          credentialId: 'c1',
          name: 'Genfeed',
          url: 'https://x.com/genfeed',
        }),
        buildConnection({ credentialId: 'c2', name: 'No Profile', url: null }),
      ],
    });

    expect(screen.queryByRole('link')).toBeNull();
    openRow('Genfeed');
    const link = screen.getByRole('link', { name: 'Open profile' });
    expect(link).toHaveAttribute('href', 'https://x.com/genfeed');
    expect(link).toHaveAttribute('target', '_blank');

    openRow('No Profile');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows the handle only when set, stripping a leading @, and never substitutes the name', () => {
    renderTable({
      connections: [
        buildConnection({
          credentialId: 'c1',
          handle: '@genfeed',
          name: 'Genfeed',
        }),
        buildConnection({ credentialId: 'c2', name: 'No Handle' }),
      ],
    });

    expect(screen.getByText('@genfeed')).toBeInTheDocument();
    expect(screen.queryByText('@No Handle')).not.toBeInTheDocument();
    expect(screen.getByText('No Handle')).toBeInTheDocument();
  });

  it.each([
    ['a disconnected account', { isConnected: false }],
    ['an account whose sign-in never finished', { externalId: undefined }],
    ['an expired account', { accessTokenExpiry: '2020-01-01T00:00:00.000Z' }],
  ])(
    'says Reconnect for %s, whatever its last check said',
    (_case, overrides) => {
      renderTable({
        connections: [buildConnection(overrides)],
        readiness: {
          contexts: { 'cred-1': buildContext() },
          failedCredentialIds: [],
        },
      });

      expect(rowOf('Account').getByText('Reconnect')).toBeVisible();
      expect(screen.queryByText('Connected')).not.toBeInTheDocument();
    },
  );

  it('names the failed check of a blocked account, and counts it', () => {
    renderTable({
      connections: [
        buildConnection({ credentialId: 'ok', name: 'Alpha' }),
        buildConnection({ credentialId: 'blocked', name: 'Zed' }),
      ],
      readiness: {
        contexts: {
          blocked: buildContext({
            canSchedule: false,
            permissionScopeStatus: 'fail',
            quotaStatus: 'unknown',
            state: 'blocked',
          }),
          ok: buildContext(),
        },
        failedCredentialIds: [],
      },
    });

    expect(rowOf('Alpha').getByText('Connected')).toBeVisible();
    expect(rowOf('Zed').getByText('Check permissions')).toBeVisible();
    expect(screen.getByText('2 accounts, 1 needs attention')).toBeVisible();
  });

  it('shows a working account on a platform without scheduling as connected', () => {
    renderTable({
      connections: [
        buildConnection({
          credentialId: 'ads',
          name: 'Ads',
          platform: CredentialPlatform.GOOGLE_ADS,
        }),
      ],
      readiness: {
        contexts: {
          ads: buildContext({
            callbackUrlStatus: 'unknown',
            canSchedule: false,
            diagnostics: [
              {
                classification: 'unknown',
                code: 'scheduler_channel_unavailable',
                details: { credentialCanSchedule: true },
                isRetryable: false,
                message: 'google_ads scheduling is not supported.',
                severity: 'error',
              } as AccountPublishingContext['readiness']['diagnostics'][number],
            ],
            state: 'blocked',
          }),
        },
        failedCredentialIds: [],
      },
    });

    expect(rowOf('Ads').getByText('Connected')).toBeVisible();
    expect(screen.getByText('1 account')).toBeVisible();
    openRow('Ads');
    expect(
      screen.getByText(
        'Connected. Genfeed does not schedule posts to this platform.',
      ),
    ).toBeVisible();
  });

  it('puts the account count on the control row of the page header', () => {
    const toolsElement = document.createElement('div');
    document.body.append(toolsElement);
    render(
      <PageHeaderSlotContext.Provider
        value={{
          controlsElement: null,
          iconActionsElement: null,
          primaryElement: null,
          secondaryElement: null,
          titleElement: null,
          toolsElement,
        }}
      >
        <AccountsTable
          accountHealth={[]}
          connections={[buildConnection()]}
          onConnectAccount={vi.fn()}
          onGoLive={vi.fn()}
          onOpenSettings={vi.fn()}
          onReconnect={vi.fn()}
          readiness={{ contexts: {}, failedCredentialIds: [] }}
          reconnectingCredentialId={null}
          unavailablePlatforms={new Set()}
        />
      </PageHeaderSlotContext.Provider>,
    );

    expect(within(toolsElement).getByText('1 account')).toBeVisible();
    toolsElement.remove();
  });

  it('puts accounts that need something first, then sorts by platform and name', () => {
    renderTable({
      connections: [
        buildConnection({ credentialId: 'x', name: 'Zed' }),
        buildConnection({
          credentialId: 'tb',
          name: 'Bravo',
          platform: CredentialPlatform.TIKTOK,
        }),
        buildConnection({
          credentialId: 'ta',
          name: 'Alpha',
          platform: CredentialPlatform.TIKTOK,
        }),
        buildConnection({
          credentialId: 'yt',
          isConnected: false,
          name: 'Stale',
          platform: CredentialPlatform.YOUTUBE,
        }),
      ],
    });

    expect(
      screen
        .getAllByRole('button', { name: /^Details for/ })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([
      'Details for Stale',
      'Details for Alpha',
      'Details for Bravo',
      'Details for Zed',
    ]);
  });

  it('says a check is running, and that a failed one was not made', () => {
    renderTable({
      connections: [
        buildConnection({ credentialId: 'c1', name: 'Pending' }),
        buildConnection({ credentialId: 'c2', name: 'Broken' }),
      ],
      readiness: { contexts: {}, failedCredentialIds: ['c2'] },
    });

    expect(rowOf('Pending').getByText('Checking')).toBeVisible();
    expect(rowOf('Broken').getByText('Not checked')).toBeVisible();
    openRow('Broken');
    expect(
      screen.getByText(
        'This account could not be checked. Reload the page to try again.',
      ),
    ).toBeVisible();
  });

  it('uses the live account health passed down, not only the one on the connection', () => {
    renderTable({
      accountHealth: [
        {
          credentialId: 'cred-1',
          reconnect: { isAvailable: true, reason: 'partial_scopes' },
        } as AccountHealthSummary,
      ],
    });

    expect(rowOf('Account').getByText('Reconnect')).toBeVisible();
  });

  it('opens a row in place on the next step and the checks, and closes it again', () => {
    renderTable({
      readiness: {
        contexts: {
          'cred-1': buildContext({
            permissionScopeStatus: 'fail',
            requiredAction: 'Reconnect the LinkedIn account.',
            state: 'blocked',
          }),
        },
        failedCredentialIds: [],
      },
    });

    expect(
      screen.queryByText('Reconnect the LinkedIn account.'),
    ).not.toBeInTheDocument();
    fireEvent.click(rowOf('Account').getByText('Account'));
    expect(screen.getByText('Reconnect the LinkedIn account.')).toBeVisible();
    expect(screen.getByText('Permissions: failed')).toBeVisible();
    expect(screen.getByText('Token: pass')).toBeVisible();

    openRow('Account');
    expect(
      screen.queryByText('Reconnect the LinkedIn account.'),
    ).not.toBeInTheDocument();
  });

  it('shows and copies diagnostics with their secrets removed', () => {
    renderTable({
      readiness: {
        contexts: {
          'cred-1': buildContext({
            diagnostics: [LEAKY_DIAGNOSTIC],
            permissionScopeStatus: 'fail',
            state: 'blocked',
          }),
        },
        failedCredentialIds: [],
      },
    });
    openRow('Account');

    expect(
      screen.getByText(/Publishing permission is missing\. token=\[REDACTED\]/),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Copy diagnostics' }));
    const copied = mocks.copyToClipboard.mock.calls[0][0] as string;
    expect(copied).toContain(
      'Publishing permission is missing. token=[REDACTED]',
    );
    expect(copied).toContain('Token: Pass');
    expect(copied).not.toContain('must-not-render-or-copy');
  });

  it('reconnects and opens the settings of the open account', () => {
    const connection = buildConnection({ isConnected: false, name: 'Stale' });
    const { onOpenSettings, onReconnect } = renderTable({
      connections: [connection],
    });
    openRow('Stale');

    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    expect(onReconnect).toHaveBeenCalledWith(connection);
    fireEvent.click(screen.getByRole('button', { name: 'Account settings' }));
    expect(onOpenSettings).toHaveBeenCalledWith(connection);
  });

  it('disables Reconnect for the account that is reconnecting, not its sibling on the same platform', () => {
    renderTable({
      connections: [
        buildConnection({ credentialId: 'c1', name: 'Alpha' }),
        buildConnection({ credentialId: 'c2', name: 'Bravo' }),
      ],
      reconnectingCredentialId: 'c2',
    });

    openRow('Alpha');
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled();
    openRow('Bravo');
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeDisabled();
  });

  it('disables Reconnect while the platform is unavailable', () => {
    renderTable({
      unavailablePlatforms: new Set([CredentialPlatform.TWITTER]),
    });

    openRow('Account');
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeDisabled();
  });

  it('flags an X account that publishes but has no access to DMs', () => {
    renderTable({
      connections: [buildConnection({ directMessageCapability: 'reconnect' })],
      readiness: {
        contexts: { 'cred-1': buildContext() },
        failedCredentialIds: [],
      },
    });

    expect(rowOf('Account').getByText('DMs need reconnect')).toBeVisible();
    openRow('Account');
    expect(
      screen.getByText(/This X account has no access to DMs/),
    ).toBeVisible();
  });

  it.each([
    ['its checks have not come back', undefined],
    [
      'a check is unknown',
      buildContext({ quotaStatus: 'unknown', state: 'unknown' }),
    ],
  ])('flags an X account with no access to DMs while %s', (_case, context) => {
    renderTable({
      connections: [buildConnection({ directMessageCapability: 'reconnect' })],
      readiness: {
        contexts: context ? { 'cred-1': context } : {},
        failedCredentialIds: [],
      },
    });

    expect(rowOf('Account').getByText('DMs need reconnect')).toBeVisible();
    expect(screen.getByText('1 account, 1 needs attention')).toBeVisible();
  });

  it('names the failed check before missing DM access when publishing is blocked', () => {
    renderTable({
      connections: [buildConnection({ directMessageCapability: 'reconnect' })],
      readiness: {
        contexts: {
          'cred-1': buildContext({
            canSchedule: false,
            permissionScopeStatus: 'fail',
            state: 'blocked',
          }),
        },
        failedCredentialIds: [],
      },
    });

    expect(rowOf('Account').getByText('Check permissions')).toBeVisible();
    expect(screen.queryByText('DMs need reconnect')).not.toBeInTheDocument();
  });

  it('says on the row whether its details are open, and what its status is', () => {
    renderTable({
      readiness: {
        contexts: { 'cred-1': buildContext() },
        failedCredentialIds: [],
      },
    });
    const details = screen.getByRole('button', { name: 'Details for Account' });

    expect(details).toHaveAccessibleDescription('Connected');
    expect(details).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(details);
    expect(details).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(details);
    expect(details).toHaveAttribute('aria-expanded', 'false');
  });

  it('offers Go live on a connected Facebook Page only, once it is offered', () => {
    const page = buildConnection({
      credentialId: 'fb',
      name: 'Page',
      platform: CredentialPlatform.FACEBOOK,
    });
    const connections = [
      page,
      buildConnection({ credentialId: 'x', name: 'Other' }),
      buildConnection({
        credentialId: 'stale',
        isConnected: false,
        name: 'Stale Page',
        platform: CredentialPlatform.FACEBOOK,
      }),
    ];
    mocks.isFacebookLiveOffered = true;
    const { onGoLive } = renderTable({ connections });

    for (const name of ['Other', 'Stale Page']) {
      openRow(name);
      expect(screen.queryByRole('button', { name: 'Go live' })).toBeNull();
    }
    openRow('Page');
    fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
    expect(onGoLive).toHaveBeenCalledWith(page);
  });

  it('shows a Facebook login without a Page as Meta Ads only, with nothing to fix and no live video', () => {
    mocks.isFacebookLiveOffered = true;
    renderTable({
      connections: [
        buildConnection({
          externalId: null,
          name: 'Person',
          platform: CredentialPlatform.FACEBOOK,
        }),
      ],
    });

    expect(rowOf('Person').getByText('Meta Ads only')).toBeVisible();
    expect(screen.getByText('1 account')).toBeVisible();
    openRow('Person');
    expect(screen.getByText(/shared no Page with this login/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Go live' })).toBeNull();
  });

  it('hides Go live while Facebook Live is not offered', () => {
    renderTable({
      connections: [
        buildConnection({
          name: 'Page',
          platform: CredentialPlatform.FACEBOOK,
        }),
      ],
    });

    openRow('Page');
    expect(screen.queryByRole('button', { name: 'Go live' })).toBeNull();
  });

  it('shows an empty state with a Connect account action when there are no accounts', () => {
    const { onConnectAccount } = renderTable({ connections: [] });

    expect(screen.getByText('No accounts connected yet')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect account' }));
    expect(onConnectAccount).toHaveBeenCalledTimes(1);
  });
});
