'use client';

import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Megaphone } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { AdsLoginGateProps } from '@/features/ads/props/ads-manager.props';

/** The page once the brand has an ad login, else how to connect one. */
export default function AdsLoginGate({
  children,
  logins: { areLoginsReady, hasCredentialsError, logins, refreshBrands },
}: AdsLoginGateProps) {
  const translate = useTranslations('pages.adsManager');
  const router = useRouter();
  const settingsModalHref = useSettingsModalHref();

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
  if (logins.length === 0)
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
  return children;
}
