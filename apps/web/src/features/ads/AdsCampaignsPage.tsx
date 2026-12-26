'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant, MemberRole } from '@genfeedai/contracts';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { toConnectedAccount } from '@genfeedai/helpers/publisher/connected-account.helper';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import { accountFilterOption } from '@ui/display/connected-account/account-filter-option';
import Container from '@ui/layout/container/Container';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Alert, AlertActions, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Megaphone } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import AdsBreadcrumb from '@/features/ads/AdsBreadcrumb';
import AdsConnectionNotice from '@/features/ads/AdsConnectionNotice';
import AdsEntityTable from '@/features/ads/AdsEntityTable';
import AdsResultTotals from '@/features/ads/AdsResultTotals';
import {
  ADS_DATE_RANGES,
  ADS_STATUS_FILTERS,
  buildAdsManagerQuery,
  canEditAdsLogin,
  canEditLevel,
  DEFAULT_ADS_DATE_RANGE,
  filterEntityRows,
  getAdsLevel,
  getAdsLogins,
  getCredentialAdsPlatform,
  pickAdAccount,
  pickAdsLogin,
} from '@/features/ads/ads-manager.helpers';
import type { AdsManagerLocation } from '@/features/ads/props/ads-manager.props';
import {
  useAdAccounts,
  useAdsManagerData,
} from '@/features/ads/use-ads-manager-data';
import { useConnectorsModalHref } from '@/features/connectors/modal/use-connectors-modal';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';

/** The campaigns, ad sets and ads a brand already runs, with their results. */
export default function AdsCampaignsPage() {
  const translate = useTranslations('pages.adsManager');
  const {
    credentialsError,
    credentialsLoading,
    isBrandScopeResolved,
    isReady,
    refreshBrands,
    selectedBrand,
  } = useBrand();
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const currentQuery = useSearchParams()?.toString() ?? '';
  const location: AdsManagerLocation = Object.fromEntries(
    new URLSearchParams(currentQuery),
  );
  const { search, setSearch } = useAdminSearchParam();
  const connectorsHref = useConnectorsModalHref();

  const datePreset =
    ADS_DATE_RANGES.find((range) => range === location.range) ??
    DEFAULT_ADS_DATE_RANGE;
  const status =
    ADS_STATUS_FILTERS.find((filter) => filter === location.status) ?? 'all';
  const level = getAdsLevel(location);

  const areLoginsReady = isReady && isBrandScopeResolved && !credentialsLoading;
  const logins = getAdsLogins(selectedBrand?.credentials ?? []);
  const login = areLoginsReady
    ? pickAdsLogin(logins, location.credential)
    : undefined;
  const platform = login ? getCredentialAdsPlatform(login) : undefined;
  const accounts = useAdAccounts(login, platform);
  const account = pickAdAccount(accounts.data ?? [], location.account);
  const scope: AdsAccountScope | undefined =
    login && platform && account
      ? {
          adAccountId: account.id,
          credentialId: login.id,
          ...(account.loginCustomerId
            ? { loginCustomerId: account.loginCustomerId }
            : {}),
          platform,
        }
      : undefined;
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

  function hrefWith(key: keyof AdsManagerLocation, value?: string): string {
    const query = buildAdsManagerQuery(currentQuery, key, value);
    return query ? `${pathname}?${query}` : pathname;
  }

  function choose(key: keyof AdsManagerLocation, value?: string): void {
    router.replace(hrefWith(key, value), { scroll: false });
  }

  function clearFilters(): void {
    const params = new URLSearchParams(currentQuery);
    params.delete('range');
    params.delete('status');
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  }

  function refresh(): void {
    void accounts.refetch();
    if (account) {
      void list.refetch();
      void results.refetch();
    }
  }

  function renderBody() {
    if (credentialsError)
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
            onClick: () => router.push(connectorsHref('socials')),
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
                ...(login && logins.length > 1
                  ? [
                      {
                        isCounted: false,
                        key: 'credential',
                        label: translate('filters.login'),
                        onChange: (value: string) =>
                          choose('credential', value),
                        options: logins.map((item) =>
                          accountFilterOption(
                            toConnectedAccount(item),
                            item.id,
                          ),
                        ),
                        selection: 'single' as const,
                        value: login.id,
                      },
                    ]
                  : []),
                ...(account
                  ? [
                      {
                        isCounted: false,
                        key: 'account',
                        label: translate('filters.account'),
                        onChange: (value: string) => choose('account', value),
                        options: (accounts.data ?? []).map((item) => ({
                          isLiteral: true,
                          label: item.name || item.id,
                          value: item.id,
                        })),
                        selection: 'single' as const,
                        value: account.id,
                      },
                    ]
                  : []),
                {
                  defaultValue: DEFAULT_ADS_DATE_RANGE,
                  key: 'range',
                  label: translate('filters.range'),
                  onChange: (value) =>
                    choose(
                      'range',
                      value === DEFAULT_ADS_DATE_RANGE ? undefined : value,
                    ),
                  options: ADS_DATE_RANGES.map((range) => ({
                    label: translate(`ranges.${range}`),
                    value: range,
                  })),
                  selection: 'single',
                  value: datePreset,
                },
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
              onClear={clearFilters}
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
        {renderBody()}
      </div>
    </Container>
  );
}
