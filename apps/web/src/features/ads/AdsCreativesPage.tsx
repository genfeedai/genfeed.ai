'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { isBrandRemixAdPlatform } from '@genfeedai/contracts/api-types/contracts';
import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Alert, AlertActions, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Images } from 'lucide-react';
import { useTranslations } from 'next-intl';
import AdsAccountGate from '@/features/ads/AdsAccountGate';
import AdsCreativesGrid from '@/features/ads/AdsCreativesGrid';
import {
  ADS_CREATIVE_SORTS,
  getAdsDatePreset,
  MIN_RANKED_IMPRESSIONS,
} from '@/features/ads/ads-manager.helpers';
import type { AdsEntityRow } from '@/features/ads/props/ads-manager.props';
import { useAdsAccount } from '@/features/ads/use-ads-account';
import { useAdsAccountFacets } from '@/features/ads/use-ads-account-facets';
import { useAdsLocation } from '@/features/ads/use-ads-location';
import { useAdsCreatives } from '@/features/ads/use-ads-manager-data';
import {
  DiscoveryRemixProvider,
  useDiscoveryRemix,
} from '@/features/research/remix/DiscoveryRemixProvider';
import RemixBriefInspector from '@/features/research/remix/RemixBriefInspector';

const DEFAULT_SORT = ADS_CREATIVE_SORTS[0];

function AdsCreativesContent() {
  const translate = useTranslations('pages.adsManager');
  const { choose, clear, location } = useAdsLocation();
  const remix = useDiscoveryRemix();
  const datePreset = getAdsDatePreset(location.range);
  const sort =
    ADS_CREATIVE_SORTS.find((item) => item === location.sort) ?? DEFAULT_SORT;
  const selection = useAdsAccount(location);
  const { account, accounts, login, scope } = selection;
  const { previews, results, rows, totals } = useAdsCreatives({
    datePreset,
    page: Math.max(1, Math.floor(Number(location.page)) || 1),
    scope,
    sort,
  });
  const facets = useAdsAccountFacets(selection, datePreset, choose);

  function remixAd({ id }: AdsEntityRow): void {
    if (!scope || !isBrandRemixAdPlatform(scope.platform)) return;
    void remix.openRemix({
      ...scope,
      adId: id,
      kind: 'connected_ad',
      platform: scope.platform,
    });
  }

  function refresh(): void {
    void accounts.refetch();
    if (scope) void results.refetch();
    if (rows.length > 0) void previews.refetch();
  }

  function renderBody() {
    if (!account || !scope) return null;
    if (results.isLoading)
      return <InlineMessage tone="muted">{translate('loading')}</InlineMessage>;
    if (results.isError)
      return (
        <EmptyState
          action={{
            label: translate('errors.retry'),
            onClick: () => void results.refetch(),
          }}
          icon={Images}
          surface="card"
          title={translate('creatives.errors.results')}
        />
      );
    if (rows.length === 0)
      return (
        <EmptyState
          description={translate('creatives.empty.description')}
          icon={Images}
          surface="card"
          title={translate('creatives.empty.title')}
        />
      );
    return (
      <>
        {previews.isError ? (
          <Alert variant="warning">
            <AlertTitle>{translate('creatives.errors.previews')}</AlertTitle>
            <AlertActions>
              <Button
                label={translate('errors.retry')}
                onClick={() => void previews.refetch()}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              />
            </AlertActions>
          </Alert>
        ) : null}
        <InlineMessage size="xs" tone="muted">
          {sort === 'ctr'
            ? translate('creatives.rankedByCtr', {
                minimum: formatFullNumber(MIN_RANKED_IMPRESSIONS),
              })
            : translate('creatives.rankedBy', {
                metric: translate(`creatives.rankedMetrics.${sort}`),
              })}
        </InlineMessage>
        <AdsCreativesGrid
          account={account}
          isLoadingPreviews={previews.isLoading}
          key={`${scope.credentialId}:${scope.adAccountId}`}
          onRemix={isBrandRemixAdPlatform(scope.platform) ? remixAd : undefined}
          rows={rows}
          sort={sort}
        />
        <AutoPagination
          totalLabel={translate('creatives.total')}
          totals={totals}
        />
      </>
    );
  }

  return (
    <Container
      icon={Images}
      label={translate('creatives.title')}
      refresh={
        login && (
          <ButtonRefresh
            isDisabled={login.adsCapability === 'reconnect'}
            isRefreshing={
              accounts.isFetching || results.isFetching || previews.isFetching
            }
            onClick={refresh}
          />
        )
      }
      right={
        login && (
          <SubbarControls
            filters={
              <FilterMenu
                facets={[
                  ...facets,
                  {
                    defaultValue: DEFAULT_SORT,
                    isCounted: false,
                    key: 'sort',
                    label: translate('creatives.sort'),
                    onChange: (value) =>
                      choose(
                        'sort',
                        value === DEFAULT_SORT ? undefined : value,
                      ),
                    options: ADS_CREATIVE_SORTS.map((item) => ({
                      label: translate(`columns.${item}`),
                      value: item,
                    })),
                    selection: 'single',
                    value: sort,
                  },
                ]}
                onClear={() => clear(['range'])}
              />
            }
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

/** A brand's own ads by picture, ranked by results, each ready to remix. */
export default function AdsCreativesPage() {
  return (
    <DiscoveryRemixProvider>
      <RemixBriefInspector />
      <AdsCreativesContent />
    </DiscoveryRemixProvider>
  );
}
