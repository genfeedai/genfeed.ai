'use client';

import { MemberRole } from '@genfeedai/contracts';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Lightbulb } from 'lucide-react';
import { useTranslations } from 'next-intl';
import AdsAccountGate from '@/features/ads/AdsAccountGate';
import AdsConnectionNotice from '@/features/ads/AdsConnectionNotice';
import AdsRecommendationsTable from '@/features/ads/AdsRecommendationsTable';
import {
  canEditAdsLogin,
  MIN_RANKED_IMPRESSIONS,
} from '@/features/ads/ads-manager.helpers';
import { useAdsAccount } from '@/features/ads/use-ads-account';
import { useAdsAccountFacets } from '@/features/ads/use-ads-account-facets';
import { useAdsLocation } from '@/features/ads/use-ads-location';
import { useAdsRecommendations } from '@/features/ads/use-ads-manager-data';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';

/** What to change in a brand's Meta ads. Nothing changes without a yes. */
export default function AdsRecommendationsPage() {
  const translate = useTranslations('pages.adsManager');
  const { choose, clear, location } = useAdsLocation();
  const selection = useAdsAccount(location, AdsPlatform.META);
  const { account, accounts, login, scope } = selection;
  // The API refuses changes from anyone else, so they are not offered.
  const role = useUserRole();
  const canManage = role === MemberRole.OWNER || role === MemberRole.ADMIN;
  const canEdit = Boolean(login && canEditAdsLogin(login, AdsPlatform.META));
  const recommendations = useAdsRecommendations(scope);
  const facets = useAdsAccountFacets(selection, undefined, choose);

  function refresh(): void {
    void accounts.refetch();
    if (scope) void recommendations.refetch();
  }

  function renderBody() {
    if (!account || !scope || !login) return null;
    if (recommendations.isLoading)
      return <InlineMessage tone="muted">{translate('loading')}</InlineMessage>;
    // Old advice is not shown: acting on it could be wrong by now.
    if (recommendations.isError || !recommendations.data)
      return (
        <EmptyState
          action={{
            label: translate('errors.retry'),
            onClick: () => void recommendations.refetch(),
          }}
          icon={Lightbulb}
          surface="card"
          title={translate('recommendations.error')}
        />
      );
    const minimum = formatFullNumber(MIN_RANKED_IMPRESSIONS);
    if (recommendations.data.length === 0)
      return (
        <EmptyState
          description={translate('recommendations.empty.description', {
            minimum,
          })}
          icon={Lightbulb}
          surface="card"
          title={translate('recommendations.empty.title')}
        />
      );
    return (
      <>
        {canManage && !canEdit ? (
          <AdsConnectionNotice
            credential={login}
            kind={
              login.adsEditCapability === 'reconnect'
                ? 'editPermission'
                : 'editNotice'
            }
          />
        ) : null}
        <InlineMessage tone="muted">
          {translate('recommendations.basis', { minimum })}
        </InlineMessage>
        <AdsRecommendationsTable
          account={account}
          recommendations={recommendations.data}
          writeScope={canManage && canEdit ? scope : undefined}
        />
      </>
    );
  }

  return (
    <Container
      icon={Lightbulb}
      label={translate('recommendations.title')}
      refresh={
        login && (
          <ButtonRefresh
            isDisabled={login.adsCapability === 'reconnect'}
            isRefreshing={accounts.isFetching || recommendations.isFetching}
            onClick={refresh}
          />
        )
      }
      right={
        login &&
        facets.length > 0 && (
          <SubbarControls
            filters={<FilterMenu facets={facets} onClear={() => clear([])} />}
          />
        )
      }
      titleVisibility="sr-only"
    >
      <div className="space-y-4">
        <AdsAccountGate selection={selection}>{renderBody()}</AdsAccountGate>
      </div>
    </Container>
  );
}
