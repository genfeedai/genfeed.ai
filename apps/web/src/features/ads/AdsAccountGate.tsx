'use client';

import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Megaphone } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import AdsConnectionNotice from '@/features/ads/AdsConnectionNotice';
import type { AdsAccountGateProps } from '@/features/ads/props/ads-manager.props';
import { useSettingsModalHref } from '@/features/settings/modal/use-settings-modal';

/** The page once an ad account is chosen, else what stands in the way. */
export default function AdsAccountGate({
  children,
  selection,
}: AdsAccountGateProps) {
  const translate = useTranslations('pages.adsManager');
  const router = useRouter();
  const settingsModalHref = useSettingsModalHref();
  const {
    account,
    accounts,
    areLoginsReady,
    hasCredentialsError,
    login,
    platform,
    refreshBrands,
  } = selection;

  if (hasCredentialsError)
    return (
      <EmptyState
        action={{
          label: translate('errors.retry'),
          onClick: () => void refreshBrands(),
        }}
        icon={Megaphone}
        surface="card"
        title={translate('errors.credentials')}
      />
    );
  if (!areLoginsReady)
    return <InlineMessage tone="muted">{translate('loading')}</InlineMessage>;
  if (!login || !platform)
    return (
      <EmptyState
        action={{
          label: translate('connect.action'),
          onClick: () => router.push(settingsModalHref('brand/accounts')),
        }}
        description={translate('connect.description')}
        icon={Megaphone}
        surface="card"
        title={translate('connect.title')}
      />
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
  if (!account)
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
