'use client';

import type { LinkClickTotals } from '@genfeedai/contracts/interfaces';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import type { TableColumn } from '@props/ui/display/table.props';
import Table from '@ui/display/table/Table';
import { useTranslations } from 'next-intl';
import type { LinkRankingTableProps } from '@/features/analytics/props/analytics-links.props';

/** What brought the most clicks, grouped by one value. */
export default function LinkRankingTable<TRow extends LinkClickTotals>({
  getHref,
  getKey,
  getLabel,
  isLoading,
  label,
  nameHeader,
  rows,
}: LinkRankingTableProps<TRow>) {
  const translate = useTranslations('pages.analytics.links');
  const columns: TableColumn<TRow>[] = [
    {
      header: nameHeader,
      key: 'name',
      render: (row) => (
        <span className="font-semibold break-all">{getLabel(row)}</span>
      ),
      sortable: false,
    },
    {
      header: translate('clicks'),
      key: 'clicks',
      render: (row) => formatCompactNumber(row.clicks),
      sortable: false,
    },
    {
      header: translate('uniqueClicks'),
      key: 'uniqueClicks',
      render: (row) => formatCompactNumber(row.uniqueClicks),
      sortable: false,
    },
  ];

  return (
    <Table<TRow>
      label={label}
      items={rows}
      isLoading={isLoading}
      columns={columns}
      emptyLabel={translate('noRanking')}
      getRowKey={getKey}
      getRowLink={(row) => {
        const rowHref = getHref?.(row);
        return rowHref ? { href: rowHref, label: getLabel(row) } : undefined;
      }}
    />
  );
}
