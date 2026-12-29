'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  AdsPlatform,
  type UnifiedAdAccount,
} from '@genfeedai/contracts/interfaces';
import { toConnectedAccount } from '@genfeedai/helpers/publisher/connected-account.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import AppTable from '@ui/display/table/Table';
import { Badge } from '@ui/primitives/badge';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import AdsReconnectButton from '@/features/ads/AdsReconnectButton';
import {
  canEditAdsLogin,
  formatMetaConstant,
  getCredentialAdsPlatform,
  isActiveAdAccount,
} from '@/features/ads/ads-manager.helpers';
import type { AdsConnectionCardProps } from '@/features/ads/props/ads-manager.props';
import { useAdAccounts } from '@/features/ads/use-ads-manager-data';

const STATE_VARIANTS = {
  checking: 'secondary',
  disconnected: 'destructive',
  failed: 'destructive',
  noAccess: 'warning',
  viewOnly: 'warning',
  working: 'success',
} as const;

/** Meta names its account states by number. */
const META_ACCOUNT_STATES: Record<string, string> = {
  '2': 'disabled',
  '3': 'unsettled',
  '7': 'riskReview',
  '8': 'settlement',
  '9': 'gracePeriod',
  '100': 'closing',
  '101': 'closed',
};

/** One ad login: whether it works, and the ad accounts it reaches. */
export default function AdsConnectionCard({
  credential,
}: AdsConnectionCardProps) {
  const translate = useTranslations('pages.adsManager');
  const { href } = useOrgUrl();
  const platform = getCredentialAdsPlatform(credential);
  const accounts = useAdAccounts(
    credential.isConnected ? credential : undefined,
    platform,
  );
  if (!platform) return null;
  const platformName = translate(`platforms.${platform}`);
  const state = getState();

  function getState(): keyof typeof STATE_VARIANTS {
    if (!credential.isConnected) return 'disconnected';
    if (credential.adsCapability === 'reconnect') return 'noAccess';
    if (accounts.isError) return 'failed';
    if (!accounts.data) return 'checking';
    return platform && canEditAdsLogin(credential, platform)
      ? 'working'
      : 'viewOnly';
  }

  function renderStatus({ status }: UnifiedAdAccount) {
    if (!status) return '—';
    if (isActiveAdAccount(status))
      return <Badge variant="success">{translate('statuses.active')}</Badge>;
    const known =
      platform === AdsPlatform.META ? META_ACCOUNT_STATES[status] : undefined;
    return (
      <Badge variant="warning">
        {known
          ? translate(`accounts.metaStates.${known}`)
          : formatMetaConstant(status)}
      </Badge>
    );
  }

  return (
    <WorkspaceSurface
      actions={
        <>
          <Badge variant={STATE_VARIANTS[state]}>
            {translate(`accounts.states.${state}.label`)}
          </Badge>
          {state === 'working' || state === 'checking' ? null : (
            <AdsReconnectButton
              credential={credential}
              label={translate('accounts.reconnect')}
            />
          )}
        </>
      }
      data-testid={`ads-connection-${credential.id}`}
      framed={false}
      title={
        <ConnectedAccount
          account={toConnectedAccount(credential)}
          layout="stacked"
        />
      }
    >
      {state === 'working' ? null : (
        <InlineMessage tone="muted">
          {translate(`accounts.states.${state}.description`, {
            platform: platformName,
          })}
        </InlineMessage>
      )}
      {accounts.data ? (
        <AppTable<UnifiedAdAccount>
          ariaLabel={translate('accounts.table', { platform: platformName })}
          columns={[
            {
              className: 'min-w-48',
              header: translate('filters.account'),
              key: 'name',
              render: ({ id, name }) => name || id,
              sortValue: ({ id, name }) => name || id,
              subtext: ({ id }) => id,
            },
            {
              header: translate('filters.status'),
              key: 'status',
              render: renderStatus,
            },
            {
              header: translate('accounts.currency'),
              key: 'currency',
              render: ({ currency }) => currency || '—',
            },
            {
              header: translate('accounts.timezone'),
              key: 'timezone',
              render: ({ timezone }) => timezone || '—',
            },
          ]}
          emptyLabel={translate('noAccounts.title', { platform: platformName })}
          getRowKey={({ id }) => id}
          getRowLink={({ id, name }) => ({
            href: `${href(APP_ROUTES.ADS.CAMPAIGNS)}?${new URLSearchParams({ account: id, credential: credential.id })}`,
            label: translate('overview.openCampaigns', { name: name || id }),
          })}
          items={accounts.data}
        />
      ) : null}
    </WorkspaceSurface>
  );
}
