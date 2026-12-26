import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { CredentialPlatform } from '@genfeedai/contracts';
import type { AccountHealthSummary } from '@genfeedai/contracts/interfaces';
import type { BrandDetailSocialConnection } from '@genfeedai/props/pages/brand-detail.props';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AccountsTable from '@/features/brands/components/integrations/AccountsTable';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const facebookLive = vi.hoisted(() => ({ isOffered: false }));

vi.mock('@genfeedai/contracts/constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/contracts/constants')>()),
  get IS_FACEBOOK_LIVE_OFFERED() {
    return facebookLive.isOffered;
  },
}));

afterEach(() => {
  facebookLive.isOffered = false;
});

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

function buildHealth(
  overrides: Partial<AccountHealthSummary> = {},
): AccountHealthSummary {
  return {
    credentialId: 'cred-1',
    label: 'Account',
    platform: CredentialPlatform.TWITTER,
    riskLevel: 'low',
    score: 80,
    signals: {
      connectedDays: 10,
      profileSignals: 2,
      publishedPosts: 3,
      recentFailures: 0,
    },
    state: 'healthy',
    thresholds: {
      maxRecentFailures: 3,
      minConnectedDays: 1,
      minProfileSignals: 1,
      minPublishedPosts: 1,
    },
    ...overrides,
  };
}

const noop = () => {
  // intentionally empty — unused handlers for tests that don't assert calls
};

describe('AccountsTable', () => {
  it('shows the handle only when set, stripping a leading @, and never substitutes the name', () => {
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[
          buildConnection({
            credentialId: 'c1',
            handle: '@genfeed',
            name: 'Genfeed',
          }),
          buildConnection({ credentialId: 'c2', name: 'No Handle' }),
        ]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    expect(screen.getByText('@genfeed')).toBeInTheDocument();
    // "No Handle" has no `handle`, so no `@…` line renders for it — the
    // fallback never substitutes the display name.
    expect(screen.queryByText('@No Handle')).not.toBeInTheDocument();
    expect(screen.getByText('No Handle')).toBeInTheDocument();
  });

  it('shows a Facebook login without a Page as Meta Ads only and never offers live video', () => {
    facebookLive.isOffered = true;
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[
          buildConnection({
            externalId: null,
            name: 'Person',
            platform: CredentialPlatform.FACEBOOK,
          }),
        ]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    expect(screen.getByText(/Meta Ads only/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Meta Ads only' })).toBeVisible();
    expect(screen.queryByRole('img', { name: 'Connected' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Go live' })).toBeNull();
  });

  it('derives Needs reconnect from a disconnected (not deleted) credential', () => {
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[buildConnection({ isConnected: false })]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    expect(
      screen.getByRole('img', { name: 'Needs reconnect' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('img', { name: 'Connected' }),
    ).not.toBeInTheDocument();
  });

  it('derives Needs reconnect from a connected credential missing its externalId identity', () => {
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[buildConnection({ externalId: undefined })]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    expect(
      screen.getByRole('img', { name: 'Needs reconnect' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('img', { name: 'Connected' }),
    ).not.toBeInTheDocument();
  });

  it('derives Needs reconnect from an expired access token', () => {
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[
          buildConnection({ accessTokenExpiry: '2020-01-01T00:00:00.000Z' }),
        ]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    expect(
      screen.getByRole('img', { name: 'Needs reconnect' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('img', { name: 'Connected' }),
    ).not.toBeInTheDocument();
  });

  it('shows the refresh spinner only on the Reconnect icon of the account that is reconnecting', () => {
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[
          buildConnection({ credentialId: 'c1', name: 'Alpha' }),
          buildConnection({ credentialId: 'c2', name: 'Bravo' }),
        ]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId="c2"
        unavailablePlatforms={new Set()}
      />,
    );

    const [alphaReconnect, bravoReconnect] = screen.getAllByRole('button', {
      name: 'Reconnect',
    });

    expect(
      alphaReconnect.querySelector('.genfeed-loader-refresh-spoke'),
    ).toBeNull();
    expect(
      bravoReconnect.querySelectorAll('.genfeed-loader-refresh-spoke'),
    ).toHaveLength(8);
  });

  it('shows Connected for a fully linked account with no health data', () => {
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[buildConnection()]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    expect(screen.getByRole('img', { name: 'Connected' })).toBeInTheDocument();
  });

  it('shows status as icons with no long labels, so a connected row has no text status', () => {
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[buildConnection({ name: 'Genfeed' })]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    const row = screen.getAllByRole('row')[1];
    expect(within(row).queryByText('Connected')).not.toBeInTheDocument();
    expect(
      within(row).getByRole('img', { name: 'Connected' }),
    ).toBeInTheDocument();
  });

  it('reconnects from the warning action that replaces the status icon on hover', () => {
    const onReconnect = vi.fn();
    const connection = buildConnection({ isConnected: false, name: 'Stale' });

    render(
      <AccountsTable
        accountHealth={[]}
        connections={[connection]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={onReconnect}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    // The status icon only shows state; the actions hold the one control.
    expect(
      screen.getByRole('img', { name: 'Needs reconnect' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Needs reconnect' }),
    ).not.toBeInTheDocument();

    const reconnectButtons = screen.getAllByRole('button', {
      name: 'Reconnect',
    });
    expect(reconnectButtons).toHaveLength(1);
    fireEvent.click(reconnectButtons[0]);
    expect(onReconnect).toHaveBeenCalledWith(connection);
  });

  it('hides Go live while Facebook Live is not offered', () => {
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[
          buildConnection({
            credentialId: 'fb',
            name: 'Page',
            platform: CredentialPlatform.FACEBOOK,
          }),
        ]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Go live' })).toBeNull();
  });

  it('offers Go live on a connected Facebook Page only, once it is offered', () => {
    facebookLive.isOffered = true;
    const onGoLive = vi.fn();
    const facebook = buildConnection({
      credentialId: 'fb',
      name: 'Page',
      platform: CredentialPlatform.FACEBOOK,
    });

    render(
      <AccountsTable
        accountHealth={[]}
        connections={[
          facebook,
          buildConnection({ credentialId: 'x', name: 'Other' }),
          buildConnection({
            credentialId: 'stale',
            isConnected: false,
            name: 'Stale Page',
            platform: CredentialPlatform.FACEBOOK,
          }),
        ]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={onGoLive}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    const goLive = screen.getAllByRole('button', { name: 'Go live' });
    expect(goLive).toHaveLength(1);
    fireEvent.click(goLive[0]);
    expect(onGoLive).toHaveBeenCalledWith(facebook);
  });

  it('disables the warning action while that account reconnects or its platform is unavailable', () => {
    const connections = [
      buildConnection({
        credentialId: 'c-busy',
        isConnected: false,
        name: 'Busy',
      }),
      buildConnection({
        credentialId: 'c-down',
        isConnected: false,
        name: 'Down',
        platform: CredentialPlatform.TIKTOK,
      }),
      buildConnection({
        credentialId: 'c-ok',
        isConnected: false,
        name: 'Fine',
        platform: CredentialPlatform.YOUTUBE,
      }),
    ];

    render(
      <AccountsTable
        accountHealth={[]}
        connections={connections}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId="c-busy"
        unavailablePlatforms={new Set([CredentialPlatform.TIKTOK])}
      />,
    );

    const [, ...dataRows] = screen.getAllByRole('row');
    const buttonFor = (name: string) =>
      within(
        dataRows.find((row) => row.textContent?.includes(name)) as HTMLElement,
      ).getByRole('button', { name: 'Reconnect' });

    expect(buttonFor('Busy')).toBeDisabled();
    expect(buttonFor('Down')).toBeDisabled();
    expect(buttonFor('Fine')).toBeEnabled();
  });

  it('flags an X account without DM access with a status icon and an action that reconnects', () => {
    const onReconnect = vi.fn();
    const connection = buildConnection({
      directMessageCapability: 'reconnect',
      name: 'No DMs',
      platform: CredentialPlatform.TWITTER,
    });

    render(
      <AccountsTable
        accountHealth={[]}
        connections={[connection]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={onReconnect}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    // Still connected: the DM icon sits next to the check, not instead of it.
    expect(screen.getByRole('img', { name: 'Connected' })).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'DMs need reconnect' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'DMs need reconnect' }));
    expect(onReconnect).toHaveBeenCalledWith(connection);
  });

  it('renders the live-fetched accountHealth passed down, not just connection.accountHealth', () => {
    render(
      <AccountsTable
        accountHealth={[
          buildHealth({ credentialId: 'cred-1', state: 'warming' }),
        ]}
        connections={[
          buildConnection({
            credentialId: 'cred-1',
            platform: CredentialPlatform.TWITTER,
          }),
        ]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    // Twitter runs the warmup blueprint, so the live health's "warming"
    // state shows next to "Connected" once it's wired through.
    expect(screen.getByRole('img', { name: 'Warming' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Connected' })).toBeInTheDocument();
  });

  it('sorts rows by platform then name', () => {
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[
          buildConnection({
            credentialId: 'c-twitter',
            name: 'Zed',
            platform: CredentialPlatform.TWITTER,
          }),
          buildConnection({
            credentialId: 'c-tiktok-b',
            name: 'Bravo',
            platform: CredentialPlatform.TIKTOK,
          }),
          buildConnection({
            credentialId: 'c-tiktok-a',
            name: 'Alpha',
            platform: CredentialPlatform.TIKTOK,
          }),
        ]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    const [, ...dataRows] = screen.getAllByRole('row');
    expect(dataRows).toHaveLength(3);
    expect(dataRows[0]?.textContent).toContain('Alpha');
    expect(dataRows[1]?.textContent).toContain('Bravo');
    expect(dataRows[2]?.textContent).toContain('Zed');
  });

  it('shows an empty state with a Connect account action and no table when there are no accounts', () => {
    const onConnectAccount = vi.fn();
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[]}
        onConnectAccount={onConnectAccount}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId={null}
        unavailablePlatforms={new Set()}
      />,
    );

    expect(screen.getByText('No accounts connected yet')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('row')).not.toBeInTheDocument();

    const connectButtons = screen.getAllByRole('button', {
      name: 'Connect account',
    });
    expect(connectButtons.length).toBeGreaterThan(0);
    fireEvent.click(connectButtons[connectButtons.length - 1]);
    expect(onConnectAccount).toHaveBeenCalledTimes(1);
  });

  it('disables Reconnect only for the credential currently reconnecting', () => {
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[
          buildConnection({
            credentialId: 'c-twitter',
            platform: CredentialPlatform.TWITTER,
          }),
        ]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId="c-twitter"
        unavailablePlatforms={new Set()}
      />,
    );

    // Row actions are icon-only buttons named by their tooltip.
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeEnabled();
  });

  it('leaves a sibling account on the same platform reconnectable while one account reconnects', () => {
    // Regression: disablement used to key off `connectingPlatform ===
    // connection.platform`, so reconnecting one Twitter account disabled
    // Reconnect for every other Twitter account too. It must key off the
    // specific credentialId instead.
    render(
      <AccountsTable
        accountHealth={[]}
        connections={[
          buildConnection({
            credentialId: 'c-twitter-1',
            name: 'Reconnecting Account',
            platform: CredentialPlatform.TWITTER,
          }),
          buildConnection({
            credentialId: 'c-twitter-2',
            name: 'Other Account',
            platform: CredentialPlatform.TWITTER,
          }),
        ]}
        onConnectAccount={noop}
        onDisconnect={noop}
        onGoLive={noop}
        onOpenSettings={noop}
        onReconnect={noop}
        reconnectingCredentialId="c-twitter-1"
        unavailablePlatforms={new Set()}
      />,
    );

    // Sorted alphabetically by name within the same platform ("Other
    // Account" < "Reconnecting Account"), so find each row by its own
    // content rather than assuming an index.
    const dataRows = screen.getAllByRole('row').slice(1);
    const reconnectingRow = dataRows.find((row) =>
      row.textContent?.includes('Reconnecting Account'),
    );
    const otherRow = dataRows.find((row) =>
      row.textContent?.includes('Other Account'),
    );
    if (!reconnectingRow || !otherRow) {
      throw new Error('expected two account rows');
    }

    expect(
      within(reconnectingRow).getByRole('button', { name: 'Reconnect' }),
    ).toBeDisabled();
    expect(
      within(otherRow).getByRole('button', { name: 'Reconnect' }),
    ).toBeEnabled();
  });

  it('opens the account page when its row is clicked, with no side panel', () => {
    const onOpenSettings = vi.fn();
    const connection = buildConnection({ handle: '@genfeed', name: 'Genfeed' });

    render(
      <ContextSidebarProvider>
        <AccountsTable
          accountHealth={[]}
          connections={[connection]}
          onConnectAccount={noop}
          onDisconnect={noop}
          onGoLive={noop}
          onOpenSettings={onOpenSettings}
          onReconnect={noop}
          reconnectingCredentialId={null}
          unavailablePlatforms={new Set()}
        />
        <ContextSidebarOutlet testId="rail" />
      </ContextSidebarProvider>,
    );

    fireEvent.click(screen.getByText('@genfeed'));

    expect(onOpenSettings).toHaveBeenCalledWith(connection);
    expect(screen.queryByTestId('rail')).toBeEmptyDOMElement();
  });
});
