'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableColumn } from '@props/ui/display/table.props';
import AppTable from '@ui/display/table/Table';
import { useLocale, useTranslations } from 'next-intl';
import {
  formatAdMoney,
  formatAdRate,
  formatAdRoas,
  sumResults,
} from '@/features/ads/ads-manager.helpers';
import { toAccountQuery } from '@/features/ads/ads-overview.helpers';
import type { AdsResultTotals } from '@/features/ads/props/ads-manager.props';
import type {
  AdsOverviewAccount,
  AdsOverviewAccountsTableProps,
} from '@/features/ads/props/ads-overview.props';

interface AccountRow extends AdsOverviewAccount {
  /** Absent when the account's results could not be read. */
  totals?: AdsResultTotals;
}

/** Every chosen ad account in its own currency, linked to its campaigns. */
export default function AdsOverviewAccountsTable({
  accounts,
  range,
  reports,
}: AdsOverviewAccountsTableProps) {
  const translate = useTranslations('pages.adsManager');
  const locale = useLocale();
  const { href } = useOrgUrl();
  const rows: AccountRow[] = accounts.map((entry) => {
    const results = reports.find(({ key }) => key === entry.key)?.current;
    return { ...entry, totals: results && sumResults(results) };
  });

  function resultColumn(
    key: keyof AdsResultTotals,
    format: (value: number, row: AccountRow) => string,
  ): TableColumn<AccountRow> {
    return {
      className: 'text-right tabular-nums',
      header: translate(`columns.${key}`),
      key,
      render: (row) => {
        const value = row.totals?.[key];
        return value === undefined ? '—' : format(value, row);
      },
      sortValue: ({ totals }) => totals?.[key],
    };
  }

  return (
    <AppTable<AccountRow>
      ariaLabel={translate('overview.accounts')}
      columns={[
        {
          className: 'min-w-48',
          header: translate('filters.account'),
          key: 'name',
          render: ({ account }) => account.name || account.id,
          sortValue: ({ account }) => account.name || account.id,
          subtext: ({ account }) => translate(`platforms.${account.platform}`),
        },
        resultColumn('spend', (value, { account }) =>
          formatAdMoney(value, account.currency, locale),
        ),
        resultColumn('conversions', formatFullNumber),
        resultColumn('roas', (value) => formatAdRoas(value, locale)),
        resultColumn('impressions', formatFullNumber),
        resultColumn('clicks', formatFullNumber),
        resultColumn('ctr', (value) => formatAdRate(value, locale)),
      ]}
      emptyLabel={translate('overview.noAccounts.title')}
      getRowKey={(row) => row.key}
      getRowLink={(row) => ({
        href: `${href(APP_ROUTES.ADS.CAMPAIGNS)}?${toAccountQuery(row, { range })}`,
        label: translate('overview.openCampaigns', {
          name: row.account.name || row.account.id,
        }),
      })}
      items={rows}
    />
  );
}
