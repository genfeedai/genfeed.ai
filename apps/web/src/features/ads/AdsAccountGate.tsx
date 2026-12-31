'use client';

import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Megaphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import AdsConnectionNotice from '@/features/ads/AdsConnectionNotice';
import AdsLoginGate from '@/features/ads/AdsLoginGate';
import type { AdsAccountGateProps } from '@/features/ads/props/ads-manager.props';

/** The page once there is an ad account to show, else what stands in the way. */
export default function AdsAccountGate({
  children,
  selection,
}: AdsAccountGateProps) {
  const translate = useTranslations('pages.adsManager');
  const { accounts, login, platform } = selection;

  if (!login || !platform)
    return (
      <AdsLoginGate logins={selection} only={selection.only}>
        {null}
      </AdsLoginGate>
    );
  const platformName = translate(`platforms.${platform}`);
  if (platform === AdsPlatform.META && login.adsCapability === 'reconnect')
    return <AdsConnectionNotice credential={login} kind="permission" />;
  if (accounts.isLoading)
    return <InlineMessage tone="muted">{translate('loading')}</InlineMessage>;
  if (accounts.isError)
    return (
      <EmptyState
        action={{
          label: translate('errors.retry'),
          onClick: () => void accounts.refetch(),
        }}
        description={translate('errors.accountsHelp', {
          platform: platformName,
        })}
        icon={Megaphone}
        surface="card"
        title={translate('errors.accounts')}
      />
    );
  if (!accounts.data?.length)
    return (
      <EmptyState
        description={translate('noAccounts.description', {
          platform: platformName,
        })}
        icon={Megaphone}
        surface="card"
        title={translate('noAccounts.title', { platform: platformName })}
      />
    );
  return children;
}
