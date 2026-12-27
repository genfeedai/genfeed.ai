'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { Button } from '@ui/primitives/button';
import { Plug, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import AdsConnectionCard from '@/features/ads/AdsConnectionCard';
import AdsLoginGate from '@/features/ads/AdsLoginGate';
import { useAdsLogins } from '@/features/ads/use-ads-account';

const ADS_QUERIES = { queryKey: ['ads-manager'], type: 'active' } as const;

/** Every ad login of the brand, whether it works, and what it reaches. */
export default function AdsAccountsPage() {
  const translate = useTranslations('pages.adsManager');
  const settingsModalHref = useSettingsModalHref();
  const queryClient = useQueryClient();
  const isFetching = useIsFetching(ADS_QUERIES) > 0;
  const adsLogins = useAdsLogins();
  const { connections, refreshBrands } = adsLogins;

  function refresh(): void {
    void refreshBrands();
    void queryClient.refetchQueries(ADS_QUERIES);
  }

  return (
    <Container
      icon={Plug}
      label={translate('accounts.title')}
      refresh={
        connections.length > 0 && (
          <ButtonRefresh isRefreshing={isFetching} onClick={refresh} />
        )
      }
      right={
        connections.length > 0 && (
          <SubbarControls
            primaryAction={
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.DEFAULT}
              >
                <Link href={settingsModalHref('brand/accounts')}>
                  <Plus aria-hidden="true" className="size-4" />
                  {translate('accounts.connect')}
                </Link>
              </Button>
            }
          />
        )
      }
      titleVisibility="sr-only"
    >
      {/* A login that lapsed is shown here to be reconnected, not hidden. */}
      <AdsLoginGate logins={{ ...adsLogins, logins: connections }}>
        <div className="space-y-8">
          {connections.map((credential) => (
            <AdsConnectionCard credential={credential} key={credential.id} />
          ))}
        </div>
      </AdsLoginGate>
    </Container>
  );
}
