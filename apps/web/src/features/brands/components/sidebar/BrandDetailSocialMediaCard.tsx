'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { type CredentialPlatform, MemberRole } from '@genfeedai/contracts';
import type { AccountHealthSummary } from '@genfeedai/contracts/interfaces';
import {
  groupOAuthConnectPlatforms,
  type ResolvedOAuthConnectPlatform,
  resolveOAuthServicePath,
} from '@genfeedai/helpers/oauth/oauth-connect-platforms';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useOAuthConnectPlatforms } from '@hooks/auth/use-oauth-connect-platforms/use-oauth-connect-platforms';
import type { BrandDetailSocialMediaCardProps } from '@props/pages/brand-detail.props';
import type { ApiKeyConnectTarget } from '@props/pages/brand-integrations.props';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { ServicesService } from '@services/external/services.service';
import { CredentialsService } from '@services/organization/credentials.service';
import { useTranslations } from 'next-intl';
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import AccountHistoryImportOffers from '@/features/brands/components/integrations/AccountHistoryImportOffers';
import AccountSettingsPage from '@/features/brands/components/integrations/AccountSettingsPage';
import AccountsTable from '@/features/brands/components/integrations/AccountsTable';
import ApiKeyConnectDialog from '@/features/brands/components/integrations/ApiKeyConnectDialog';
import {
  getAccountConnectionStatus,
  getConnectionLabel,
  hasHistoryImport,
} from '@/features/brands/components/integrations/account-connection-status.util';
import ConnectAccountModal from '@/features/brands/components/integrations/ConnectAccountModal';
import FacebookLiveDialog from '@/features/brands/components/integrations/FacebookLiveDialog';
import { useAccountsReadiness } from '@/features/brands/components/integrations/use-accounts-readiness';
import { SettingsModalTrail } from '@/features/settings/modal/settings-modal-trail.context';
import {
  rememberOAuthConnectContext,
  rememberOAuthReturnTo,
} from '@/hooks/auth/use-platform-oauth-connect/oauth-connect-context';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';

// The add-bot link lives 15 minutes, so the page looks for the group that long.
const ADD_BOT_POLL_INTERVAL_MS = 10_000;
const ADD_BOT_POLL_MAX_CHECKS = 90;

type SocialConnection = BrandDetailSocialMediaCardProps['connections'][number];

/**
 * The fields `handleConnectPlatform` actually reads. Kept narrow (rather
 * than the full `ResolvedOAuthConnectPlatform`) so the same handler accepts
 * both a real catalog entry and `ConnectAccountModal`'s structurally
 * equivalent (but independently declared, to avoid a props->ui package
 * cycle — see `ConnectPlatformReadiness`) platform type.
 */
type ConnectablePlatform = Pick<
  ResolvedOAuthConnectPlatform,
  'connectMethod' | 'isConnectAvailable' | 'label' | 'platform' | 'servicePath'
>;

export default function BrandDetailSocialMediaCard({
  brandId,
  connections,
  historyImportReturnTo,
  isConnectAccountModalOpen: controlledIsConnectAccountModalOpen,
  onConnectAccountModalOpenChange,
  onRefresh,
  variant = 'page',
}: BrandDetailSocialMediaCardProps) {
  const translate = useTranslations('pages.brandSocialMedia');
  const role = useUserRole();
  // The API lets only owners and admins disconnect an account.
  const canDisconnect = role === MemberRole.OWNER || role === MemberRole.ADMIN;
  const isPageVariant = variant === 'page';
  const { getToken } = useAuthIdentity();
  const { refreshBrands } = useBrand();
  const oauthConnectPlatforms = useOAuthConnectPlatforms();
  const [
    uncontrolledIsConnectAccountModalOpen,
    setUncontrolledIsConnectAccountModalOpen,
  ] = useState(false);
  const isConnectAccountModalOpen =
    controlledIsConnectAccountModalOpen ??
    uncontrolledIsConnectAccountModalOpen;
  const setIsConnectAccountModalOpen =
    onConnectAccountModalOpenChange ?? setUncontrolledIsConnectAccountModalOpen;
  const [connectingPlatform, setConnectingPlatform] = useState<string | null>(
    null,
  );
  // Distinct from `connectingPlatform`: that one drives the header/modal's
  // *new-account* connect controls (no credential exists yet, so platform
  // is the only key available). Reconnect always targets one existing
  // credential, so its disablement must key off credentialId — otherwise
  // reconnecting one account disables Reconnect for every other account on
  // the same platform.
  const [reconnectingCredentialId, setReconnectingCredentialId] = useState<
    string | null
  >(null);
  const [accountHealth, setAccountHealth] = useState<AccountHealthSummary[]>(
    [],
  );
  const [disconnectTarget, setDisconnectTarget] =
    useState<SocialConnection | null>(null);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [settingsTarget, setSettingsTarget] = useState<SocialConnection | null>(
    null,
  );
  // Ghost, dev.to and Beehiiv connect with an API key, so they open a form
  // instead of redirecting to a provider. The target outlives the close so
  // the form keeps its fields while it animates out.
  const [apiKeyConnectTarget, setApiKeyConnectTarget] =
    useState<ApiKeyConnectTarget | null>(null);
  const [isApiKeyConnectOpen, setIsApiKeyConnectOpen] = useState(false);
  // Kept after close so the dialog does not change while it animates out.
  const [liveTarget, setLiveTarget] = useState<SocialConnection | null>(null);
  const [isLiveOpen, setIsLiveOpen] = useState(false);

  const connectedConnections = connections;
  const readiness = useAccountsReadiness(
    isPageVariant ? brandId : '',
    connections,
  );
  // Every channel stays on the connect list even once it holds an account: a
  // brand runs as many accounts per platform as it wants, so filtering the
  // connected ones out would hide the way to add the second one.
  const allPlatformGroups = useMemo(
    () => groupOAuthConnectPlatforms(oauthConnectPlatforms),
    [oauthConnectPlatforms],
  );
  const unavailablePlatforms = useMemo(
    () =>
      new Set<CredentialPlatform>(
        oauthConnectPlatforms
          .filter((item) => !item.isConnectAvailable)
          .map((item) => item.platform),
      ),
    [oauthConnectPlatforms],
  );
  const platformConnections = useMemo(() => {
    const byPlatform: Partial<Record<CredentialPlatform, SocialConnection[]>> =
      {};
    for (const connection of connectedConnections) {
      if (getAccountConnectionStatus(connection) !== 'connected') {
        continue;
      }
      byPlatform[connection.platform] = [
        ...(byPlatform[connection.platform] ?? []),
        connection,
      ];
    }
    return byPlatform;
  }, [connectedConnections]);
  const connectionHealth = useMemo(
    () =>
      connections
        .map((connection) => connection.accountHealth)
        .filter(
          (summary): summary is AccountHealthSummary => summary !== undefined,
        ),
    [connections],
  );
  const healthRows =
    accountHealth.length > 0 ? accountHealth : connectionHealth;
  const loadAccountHealth = useCallback(
    async (signal?: AbortSignal) => {
      // Gate on any visible row, not the connected count: a connected
      // credential with an expired token or a legacy identity-less row is
      // exactly the case where fetched health would explain the breakage,
      // and both read as 0 connected while still being a visible account.
      if (!brandId || connections.length === 0) {
        setAccountHealth([]);
        return;
      }

      try {
        const token = (await resolveAuthToken(getToken)) ?? '';
        if (signal?.aborted) {
          return;
        }
        const service = CredentialsService.getInstance(token);
        const summaries = await service.listBrandAccountHealth(brandId);
        if (!signal?.aborted) {
          setAccountHealth(summaries);
        }
      } catch (error) {
        if (!signal?.aborted) {
          setAccountHealth([]);
          logger.error('Failed to load account health', error);
        }
      }
    },
    // Reconnecting replaces the credentials but keeps the same row count.
    [brandId, connections, getToken],
  );

  // use-effect-audit: ignore abortable work
  useEffect(() => {
    const controller = new AbortController();
    void loadAccountHealth(controller.signal);

    return () => {
      controller.abort();
    };
  }, [loadAccountHealth]);

  // Telegram connects when the bot is added to a group in Telegram, so this
  // page re-reads the connections for a couple of minutes after the link opens.
  const addBotPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopAddBotPolling = useCallback(() => {
    if (addBotPollRef.current) {
      clearInterval(addBotPollRef.current);
      addBotPollRef.current = null;
    }
  }, []);
  // use-effect-audit: ignore releases timers, requests or subscriptions on unmount
  useEffect(() => stopAddBotPolling, [stopAddBotPolling]);

  const startAddBotPolling = () => {
    stopAddBotPolling();
    let remainingChecks = ADD_BOT_POLL_MAX_CHECKS;
    addBotPollRef.current = setInterval(() => {
      remainingChecks -= 1;
      void Promise.all([onRefresh?.(), refreshBrands()]);
      if (remainingChecks <= 0) {
        stopAddBotPolling();
      }
    }, ADD_BOT_POLL_INTERVAL_MS);
  };

  const handleConnectPlatform = async (
    item: ConnectablePlatform,
    credentialId?: string,
  ) => {
    if (!item.isConnectAvailable) {
      return;
    }

    if (item.connectMethod === 'api_key') {
      setIsConnectAccountModalOpen(false);
      setApiKeyConnectTarget({
        platform: item.platform,
        reconnectExternalId: credentialId
          ? connections.find(
              (connection) => connection.credentialId === credentialId,
            )?.externalId
          : undefined,
        servicePath: resolveOAuthServicePath(item.platform, item.servicePath),
      });
      setIsApiKeyConnectOpen(true);
      return;
    }

    if (item.connectMethod === 'add_bot_link') {
      // Opened before the first await so a popup blocker still sees the click.
      const tab = window.open('about:blank', '_blank');
      try {
        setConnectingPlatform(item.platform);
        const token = (await resolveAuthToken(getToken)) ?? '';
        const service = new ServicesService(
          resolveOAuthServicePath(item.platform, item.servicePath),
          token,
        );
        const { url } = await service.postConnect({ brandId });
        setIsConnectAccountModalOpen(false);
        if (tab) {
          tab.opener = null;
          tab.location.href = url;
        } else {
          window.open(url, '_self');
        }
        NotificationsService.getInstance().info(translate('telegramAddBot'));
        startAddBotPolling();
      } catch (error) {
        tab?.close();
        logger.error(`Failed to start ${item.platform} connect:`, error);
        NotificationsService.getInstance().error(
          translate('connectPlatformError', { platform: item.label }),
        );
      } finally {
        setConnectingPlatform(null);
      }
      return;
    }

    const platform = item.platform;
    const shouldOfferHistoryImport =
      !credentialId && hasHistoryImport(platform);
    try {
      setConnectingPlatform(platform);
      if (credentialId) {
        setReconnectingCredentialId(credentialId);
      }
      const token = (await resolveAuthToken(getToken)) ?? '';
      // Provider redirects drop query params, so /oauth/[platform] reads
      // return_to from sessionStorage after verify.
      rememberOAuthReturnTo(
        (shouldOfferHistoryImport && historyImportReturnTo) ||
          `${window.location.pathname}${window.location.search}`,
      );
      const service = new ServicesService(
        resolveOAuthServicePath(platform, item.servicePath),
        token,
      );
      // A reconnect carries the existing credentialId so the server re-links
      // the same row instead of minting a duplicate connected account.
      const credentialOAuth = await service.postConnect({
        brandId,
        ...(credentialId ? { credentialId } : {}),
        ...(shouldOfferHistoryImport
          ? { isHistoryImportRequested: false }
          : {}),
      });
      rememberOAuthConnectContext({
        brandId,
        credentialId: credentialOAuth.id || credentialId,
        shouldOfferHistoryImport,
      });
      window.open(credentialOAuth.url, '_self');
    } catch (error) {
      logger.error(`Failed to initiate ${platform} OAuth:`, error);
      NotificationsService.getInstance().error(
        translate('connectPlatformError', { platform: item.label }),
      );
      setConnectingPlatform(null);
      setReconnectingCredentialId(null);
    }
  };

  const handleReconnect = (connection: SocialConnection) => {
    const item = oauthConnectPlatforms.find(
      (entry) => entry.platform === connection.platform,
    );
    if (item) {
      void handleConnectPlatform(item, connection.credentialId);
    }
  };

  const handleConfirmDisconnect = async () => {
    if (!disconnectTarget) {
      return;
    }
    const { credentialId } = disconnectTarget;
    // The member may have gone back and opened another account while the
    // request ran: close only what still shows the account that was removed.
    const unlessDisconnected = (current: SocialConnection | null) =>
      current?.credentialId === credentialId ? null : current;

    setIsDisconnecting(true);
    try {
      const token = (await resolveAuthToken(getToken)) ?? '';
      await CredentialsService.getInstance(token).delete(credentialId);
      NotificationsService.getInstance().success(
        translate('accountDisconnected'),
      );
      setDisconnectTarget(unlessDisconnected);
      setSettingsTarget(unlessDisconnected);
      // The connection list is owned by the page, so the removed row only
      // disappears once the brand is reloaded. Brand context (agent sidebar,
      // publishing gates) reads credentials from the bootstrap, so drop its
      // client snapshot too.
      await Promise.all([onRefresh?.(), refreshBrands()]);
    } catch (error) {
      logger.error('Failed to disconnect account', error);
      NotificationsService.getInstance().error(
        translate('disconnectAccountError'),
      );
    } finally {
      setIsDisconnecting(false);
    }
  };

  const apiKeyConnectDialog = (
    <ApiKeyConnectDialog
      brandId={brandId}
      onConnected={async () => {
        await Promise.all([onRefresh?.(), refreshBrands()]);
      }}
      onOpenChange={setIsApiKeyConnectOpen}
      open={isApiKeyConnectOpen}
      target={apiKeyConnectTarget}
    />
  );

  // The account whose page is open: the one being
  // disconnected (its confirmation shows there) or the one whose settings
  // were opened from its row.
  const pageAccount = disconnectTarget ?? settingsTarget;
  // Names the open page in the Settings modal's breadcrumb; its section
  // crumb goes back to the table.
  const modalTrail = (
    <SettingsModalTrail
      onBack={() => {
        setIsApiKeyConnectOpen(false);
        setIsConnectAccountModalOpen(false);
        setSettingsTarget(null);
        setDisconnectTarget(null);
      }}
      trail={
        isConnectAccountModalOpen || isApiKeyConnectOpen
          ? [{ label: translate('connectAccount') }]
          : pageAccount
            ? [{ label: getConnectionLabel(pageAccount) }]
            : []
      }
    />
  );

  const importOffers = (
    <Suspense fallback={null}>
      <AccountHistoryImportOffers brandId={brandId} connections={connections} />
    </Suspense>
  );

  if (variant === 'dialog') {
    return (
      <>
        <ConnectAccountModal
          connectingPlatform={connectingPlatform}
          onConnect={(item) => void handleConnectPlatform(item)}
          onOpenChange={setIsConnectAccountModalOpen}
          open={isConnectAccountModalOpen}
          platformConnections={platformConnections}
          platformGroups={allPlatformGroups}
        />
        {apiKeyConnectDialog}
      </>
    );
  }

  // A page inside the Settings modal: Connect account and one account's
  // settings replace the table in place, never a dialog over the modal.
  if (isApiKeyConnectOpen) {
    return (
      <>
        {modalTrail}
        <ApiKeyConnectDialog
          brandId={brandId}
          inline
          onConnected={async () => {
            await Promise.all([onRefresh?.(), refreshBrands()]);
          }}
          onOpenChange={setIsApiKeyConnectOpen}
          open
          target={apiKeyConnectTarget}
        />
      </>
    );
  }

  if (isConnectAccountModalOpen) {
    return (
      <>
        {modalTrail}
        <ConnectAccountModal
          connectingPlatform={connectingPlatform}
          inline
          onConnect={(item) => void handleConnectPlatform(item)}
          onOpenChange={setIsConnectAccountModalOpen}
          open
          platformConnections={platformConnections}
          platformGroups={allPlatformGroups}
        />
      </>
    );
  }

  if (pageAccount) {
    return (
      <>
        {modalTrail}
        <AccountSettingsPage
          brandId={brandId}
          connection={pageAccount}
          health={healthRows.find(
            (summary) => summary.credentialId === pageAccount.credentialId,
          )}
          isConfirmingDisconnect={disconnectTarget !== null}
          isDisconnecting={isDisconnecting}
          isReconnectDisabled={
            unavailablePlatforms.has(pageAccount.platform) ||
            reconnectingCredentialId === pageAccount.credentialId
          }
          onCancelDisconnect={() => setDisconnectTarget(null)}
          onConfirmDisconnect={() => void handleConfirmDisconnect()}
          onReconnect={handleReconnect}
          onRequestDisconnect={
            canDisconnect ? () => setDisconnectTarget(pageAccount) : undefined
          }
        />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {importOffers}
      <AccountsTable
        accountHealth={healthRows}
        connections={connectedConnections}
        onConnectAccount={() => setIsConnectAccountModalOpen(true)}
        onGoLive={(connection) => {
          setLiveTarget(connection);
          setIsLiveOpen(true);
        }}
        onOpenSettings={setSettingsTarget}
        onReconnect={handleReconnect}
        readiness={readiness}
        reconnectingCredentialId={reconnectingCredentialId}
        unavailablePlatforms={unavailablePlatforms}
      />

      <FacebookLiveDialog
        connection={liveTarget}
        onOpenChange={setIsLiveOpen}
        open={isLiveOpen}
      />
    </div>
  );
}
