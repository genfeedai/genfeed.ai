'use client';

import { ButtonSize, ButtonVariant, MemberRole } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Alert, AlertActions, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Megaphone, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import AdsAccountGate from '@/features/ads/AdsAccountGate';
import AdsBreadcrumb from '@/features/ads/AdsBreadcrumb';
import AdsConnectionNotice from '@/features/ads/AdsConnectionNotice';
import AdsEntityTable from '@/features/ads/AdsEntityTable';
import AdsResultTotals from '@/features/ads/AdsResultTotals';
import {
  ADS_STATUS_FILTERS,
  canEditAdsLogin,
  canEditLevel,
  filterEntityRows,
  getAdsDatePreset,
  getAdsLevel,
} from '@/features/ads/ads-manager.helpers';
import { useAdsAccount } from '@/features/ads/use-ads-account';
import { useAdsAccountFacets } from '@/features/ads/use-ads-account-facets';
import { useAdsLocation } from '@/features/ads/use-ads-location';
import { useAdsManagerData } from '@/features/ads/use-ads-manager-data';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';

/** The campaigns, ad sets and ads a brand already runs, with their results. */
export default function AdsCampaignsPage() {
  const translate = useTranslations('pages.adsManager');
  const { href } = useOrgUrl();
  const { choose, clear, hrefWith, location } = useAdsLocation();
  const { search, setSearch } = useAdminSearchParam();
  const datePreset = getAdsDatePreset(location.range);
  const status =
    ADS_STATUS_FILTERS.find((filter) => filter === location.status) ?? 'all';
  const level = getAdsLevel(location);

  const selection = useAdsAccount(location);
  const { account, accounts, login, platform, scope } = selection;
  // The API refuses changes from anyone else, so they are not offered.
  const role = useUserRole();
  const canManage = role === MemberRole.OWNER || role === MemberRole.ADMIN;
  const editCapability = login?.adsEditCapability;
  const writeScope =
    scope &&
    login &&
    platform &&
    canManage &&
    canEditAdsLogin(login, platform) &&
    canEditLevel(platform, level)
      ? scope
      : undefined;
  const { adSetName, campaignName, list, results, rows } = useAdsManagerData({
    adSetId: location.adset,
    campaignId: location.campaign,
    datePreset,
    level,
    scope,
  });
  const visibleRows = filterEntityRows(rows, { search, status });

  const accountFacets = useAdsAccountFacets(selection, datePreset, choose);

  function refresh(): void {
    void accounts.refetch();
    if (account) {
      void list.refetch();
      void results.refetch();
    }
  }

  function renderBody() {
    if (!account) return null;
    const campaignLabel = campaignName ?? translate('levels.adset');
    return (
      <>
        <AdsBreadcrumb
          entries={[
            {
              href: level === 'campaign' ? undefined : hrefWith('campaign'),
              label: account.name,
            },
            ...(level === 'campaign'
              ? []
              : [
                  {
                    href: level === 'ad' ? hrefWith('adset') : undefined,
                    label: campaignLabel,
                  },
                ]),
            ...(level === 'ad'
              ? [{ label: adSetName ?? translate('levels.ad') }]
              : []),
          ]}
        />
        {results.isError ? (
          <Alert variant="warning">
            <AlertTitle>{translate('errors.results')}</AlertTitle>
            <AlertActions>
              <Button
                label={translate('errors.retry')}
                onClick={() => void results.refetch()}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              />
            </AlertActions>
          </Alert>
        ) : list.isError ? null : (
          <AdsResultTotals
            currency={account.currency}
            isLoading={list.isLoading || results.isLoading}
            rows={visibleRows}
          />
        )}
        <AdsEntityTable
          account={account}
          getDrillDownHref={(row) => {
            if (level === 'ad') return undefined;
            return hrefWith(level, row.id);
          }}
          hasListError={list.isError}
          isFiltered={Boolean(search) || status !== 'all'}
          isListLoading={list.isLoading}
          isResultsLoading={results.isLoading}
          key={`${login?.id ?? ''}:${account.id}:${account.loginCustomerId ?? ''}:${level}:${location.campaign ?? ''}:${location.adset ?? ''}`}
          level={level}
          onRetry={() => void list.refetch()}
          rows={visibleRows}
          writeScope={writeScope}
        />
      </>
    );
  }

  return (
    <Container
      icon={Megaphone}
      label={translate('title')}
      leading={
        login && (
          <SearchField
            ariaLabel={translate('search')}
            onSearch={setSearch}
            placeholder={translate('search')}
            value={search}
          >
            <FilterMenu
              facets={[
                ...accountFacets,
                {
                  defaultValue: 'all',
                  key: 'status',
                  label: translate('filters.status'),
                  onChange: (value) =>
                    choose('status', value === 'all' ? undefined : value),
                  options: ADS_STATUS_FILTERS.map((filter) => ({
                    label: translate(`statuses.${filter}`),
                    value: filter,
                  })),
                  selection: 'single',
                  value: status,
                },
              ]}
              isAttached
              onClear={() => clear(['range', 'status'])}
            />
          </SearchField>
        )
      }
      refresh={
        login && (
          <ButtonRefresh
            isDisabled={!login || login.adsCapability === 'reconnect'}
            isRefreshing={
              accounts.isFetching || list.isFetching || results.isFetching
            }
            onClick={refresh}
          />
        )
      }
      right={
        writeScope?.platform === AdsPlatform.META && (
          <SubbarControls
            primaryAction={
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.DEFAULT}
              >
                <Link
                  href={href(
                    `${APP_ROUTES.ADS.CREATE}?${new URLSearchParams({
                      account: writeScope.adAccountId,
                      credential: writeScope.credentialId,
                    })}`,
                  )}
                >
                  <Plus aria-hidden="true" className="size-4" />
                  {translate('create.action')}
                </Link>
              </Button>
            }
          />
        )
      }
      titleVisibility="sr-only"
    >
      <div className="space-y-4">
        {login &&
        platform === AdsPlatform.META &&
        canManage &&
        login.adsCapability !== 'reconnect' &&
        (editCapability === 'unknown' || editCapability === 'reconnect') ? (
          <AdsConnectionNotice
            credential={login}
            kind={
              editCapability === 'unknown' ? 'editNotice' : 'editPermission'
            }
          />
        ) : null}
        <AdsAccountGate selection={selection}>{renderBody()}</AdsAccountGate>
      </div>
    </Container>
  );
}
