'use client';

import type { AdsPlatform } from '@genfeedai/contracts/interfaces';
import type { FilterMenuFacet } from '@props/ui/forms/filter-menu.props';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { ChartColumn } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import AdsConnectionNotice from '@/features/ads/AdsConnectionNotice';
import AdsLoginGate from '@/features/ads/AdsLoginGate';
import AdsOverviewAccountsTable from '@/features/ads/AdsOverviewAccountsTable';
import AdsOverviewCharts from '@/features/ads/AdsOverviewCharts';
import AdsOverviewHighlights from '@/features/ads/AdsOverviewHighlights';
import AdsResultTotals from '@/features/ads/AdsResultTotals';
import {
  ADS_DATE_RANGES,
  DEFAULT_ADS_DATE_RANGE,
} from '@/features/ads/ads-manager.helpers';
import {
  ADS_OVERVIEW_DAYS,
  type AdsOverviewRange,
  MAX_OVERVIEW_ACCOUNTS,
  pickOverviewCurrency,
  reportsByDay,
} from '@/features/ads/ads-overview.helpers';
import type { AdsOverviewReport } from '@/features/ads/props/ads-overview.props';
import { useAdsLogins } from '@/features/ads/use-ads-account';
import { useAdsLocation } from '@/features/ads/use-ads-location';
import {
  useAdsOverview,
  useOverviewAccounts,
} from '@/features/ads/use-ads-overview';

const RANGES = ADS_DATE_RANGES.filter(
  (range): range is AdsOverviewRange => range in ADS_OVERVIEW_DAYS,
);
const NO_REPORTS: AdsOverviewReport[] = [];

function getComparisonKey(previousRows?: unknown[]) {
  if (!previousRows) return 'overview.notCompared';
  return previousRows.length > 0
    ? 'overview.compared'
    : 'overview.nothingBefore';
}

/** How all of a brand's ad accounts did, next to the period before. */
export default function AdsOverviewPage() {
  const translate = useTranslations('pages.adsManager');
  const locale = useLocale();
  const { choose, clear, location } = useAdsLocation();
  const range =
    RANGES.find((item) => item === location.range) ?? DEFAULT_ADS_DATE_RANGE;
  const adsLogins = useAdsLogins();
  const blockedLogin = adsLogins.logins.find(
    ({ adsCapability }) => adsCapability === 'reconnect',
  );
  const logins = adsLogins.logins.filter(
    ({ adsCapability }) => adsCapability !== 'reconnect',
  );
  const found = useOverviewAccounts(logins);
  const all = found.data?.accounts ?? [];
  const chosenKeys = location.accounts?.split(',') ?? [];
  const chosen = all.filter(({ key }) => chosenKeys.includes(key));
  const accounts = (chosen.length > 0 ? chosen : all).slice(
    0,
    MAX_OVERVIEW_ACCOUNTS,
  );
  const { ads, periods, reports } = useAdsOverview(accounts, range);
  const { currencies, currency } = pickOverviewCurrency(
    accounts,
    location.currency,
  );
  const reportOf = (key: string) =>
    (reports.data ?? NO_REPORTS).find((report) => report.key === key);
  const counted = accounts.filter(
    ({ account }) => account.currency === currency,
  );
  const countedReports = counted.flatMap(({ key }) => reportOf(key) ?? []);
  // Without a single readable account a total would be a made-up zero.
  const hasTotals =
    reports.isLoading || countedReports.some(({ current }) => current);
  const previousRows = countedReports.every(
    ({ current, previous }) => current && previous,
  )
    ? countedReports.flatMap(({ previous }) => previous ?? [])
    : undefined;
  const chartEntries = counted.flatMap(({ key, scope }) => {
    const daily = reportOf(key)?.daily;
    return daily ? [{ daily, platform: scope.platform }] : [];
  });

  const names = (keys: string[]) =>
    new Intl.ListFormat(locale).format(
      accounts
        .filter(({ key }) => keys.includes(key))
        .map(({ account }) => account.name || account.id),
    );
  const platformNames = (platforms: AdsPlatform[]) =>
    new Intl.ListFormat(locale).format(
      platforms.map((platform) => translate(`platforms.${platform}`)),
    );
  const failedResults = accounts
    .filter(({ key }) => reports.data && !reportOf(key)?.current)
    .map(({ key }) => key);
  const failedDays = counted
    .filter(
      ({ key, scope }) =>
        reports.data && reportsByDay(scope.platform) && !reportOf(key)?.daily,
    )
    .map(({ key }) => key);
  const withoutDays = counted
    .filter(({ scope }) => !reportsByDay(scope.platform))
    .map(({ key }) => key);

  const facets: FilterMenuFacet[] = [
    {
      key: 'accounts',
      label: translate('overview.accounts'),
      maxSelected: MAX_OVERVIEW_ACCOUNTS,
      onChange: (values) => choose('accounts', values.join(',') || undefined),
      options: all.map(({ account, key }) => ({
        isLiteral: true,
        label: `${account.name || account.id} · ${translate(`platforms.${account.platform}`)}`,
        value: key,
      })),
      selection: 'multiple',
      values: chosen.map(({ key }) => key),
    },
    {
      defaultValue: DEFAULT_ADS_DATE_RANGE,
      key: 'range',
      label: translate('filters.range'),
      onChange: (value) =>
        choose('range', value === DEFAULT_ADS_DATE_RANGE ? undefined : value),
      options: RANGES.map((item) => ({
        label: translate(`ranges.${item}`),
        value: item,
      })),
      selection: 'single',
      value: range,
    },
  ];
  if (currency && currencies.length > 1)
    facets.push({
      isCounted: false,
      key: 'currency',
      label: translate('overview.currency'),
      onChange: (value) => choose('currency', value),
      options: currencies.map((item) => ({
        isLiteral: true,
        label: item,
        value: item,
      })),
      selection: 'single',
      value: currency,
    });

  function refresh(): void {
    void found.refetch();
    if (accounts.length > 0) {
      void reports.refetch();
      void ads.refetch();
    }
  }

  const notes = [
    found.data?.failedPlatforms.length
      ? translate('overview.notes.failedLogins', {
          platforms: platformNames(found.data.failedPlatforms),
        })
      : null,
    failedResults.length
      ? translate('overview.notes.failedAccounts', {
          accounts: names(failedResults),
        })
      : null,
    all.length > accounts.length && chosen.length === 0
      ? translate('overview.notes.tooMany', {
          shown: accounts.length,
          total: all.length,
        })
      : null,
    currency && currencies.length > 1
      ? translate('overview.notes.currency', { currency })
      : null,
  ].filter((note) => note !== null);

  function renderReport() {
    if (found.isLoading)
      return <InlineMessage tone="muted">{translate('loading')}</InlineMessage>;
    const hasNoAnswer =
      found.isError ||
      (all.length === 0 && Boolean(found.data?.failedPlatforms.length)) ||
      reports.isError ||
      (accounts.length > 0 && failedResults.length === accounts.length);
    if (hasNoAnswer)
      return (
        <EmptyState
          action={{ label: translate('errors.retry'), onClick: refresh }}
          description={translate('overview.failed.description')}
          icon={ChartColumn}
          surface="card"
          title={translate('overview.failed.title')}
        />
      );
    if (!currency)
      return (
        <EmptyState
          description={translate('overview.noAccounts.description')}
          icon={ChartColumn}
          surface="card"
          title={translate('overview.noAccounts.title')}
        />
      );
    return (
      <>
        {notes.map((note) => (
          <InlineMessage key={note} size="xs" tone="muted">
            {note}
          </InlineMessage>
        ))}
        {hasTotals ? (
          <>
            <AdsResultTotals
              currency={currency}
              isLoading={reports.isLoading}
              previousRows={previousRows}
              rows={countedReports.flatMap(({ current }) => current ?? [])}
            />
            <InlineMessage size="xs" tone="muted">
              {translate(
                reports.data
                  ? getComparisonKey(previousRows)
                  : 'overview.compared',
                { days: ADS_OVERVIEW_DAYS[range] },
              )}
            </InlineMessage>
          </>
        ) : null}
        {chartEntries.length > 0 ? (
          <AdsOverviewCharts
            currency={currency}
            entries={chartEntries}
            period={periods.current}
          />
        ) : null}
        {withoutDays.length ? (
          <InlineMessage size="xs" tone="muted">
            {translate('overview.notes.withoutDays', {
              accounts: names(withoutDays),
            })}
          </InlineMessage>
        ) : null}
        {failedDays.length ? (
          <InlineMessage size="xs" tone="muted">
            {translate('overview.notes.failedDays', {
              accounts: names(failedDays),
            })}
          </InlineMessage>
        ) : null}
        {reports.data ? (
          <WorkspaceSurface
            framed={false}
            title={translate('overview.accounts')}
          >
            <AdsOverviewAccountsTable
              accounts={accounts}
              range={range}
              reports={reports.data}
            />
          </WorkspaceSurface>
        ) : null}
        {ads.data ? (
          <AdsOverviewHighlights ads={ads.data} range={range} />
        ) : null}
        {ads.isLoading ? (
          <InlineMessage tone="muted">{translate('loading')}</InlineMessage>
        ) : null}
        {ads.isError || ads.data?.failedKeys.length ? (
          <InlineMessage size="xs" tone="muted">
            {translate('overview.notes.failedAds', {
              accounts: names(
                ads.data?.failedKeys ?? accounts.map(({ key }) => key),
              ),
            })}
          </InlineMessage>
        ) : null}
      </>
    );
  }

  return (
    <Container
      icon={ChartColumn}
      label={translate('overview.title')}
      refresh={
        logins.length > 0 && (
          <ButtonRefresh
            isRefreshing={
              found.isFetching || reports.isFetching || ads.isFetching
            }
            onClick={refresh}
          />
        )
      }
      right={
        logins.length > 0 && (
          <SubbarControls
            filters={
              <FilterMenu
                facets={facets}
                onClear={() => clear(['accounts', 'range'])}
              />
            }
          />
        )
      }
      titleVisibility="sr-only"
    >
      <div className="space-y-4">
        {blockedLogin ? (
          <AdsConnectionNotice credential={blockedLogin} kind="permission" />
        ) : null}
        <AdsLoginGate logins={adsLogins}>
          {logins.length > 0 ? renderReport() : null}
        </AdsLoginGate>
      </div>
    </Container>
  );
}
