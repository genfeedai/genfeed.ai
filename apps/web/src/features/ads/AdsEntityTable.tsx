'use client';

import type { UnifiedInsights } from '@genfeedai/contracts/interfaces';
import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import type { TableColumn } from '@props/ui/display/table.props';
import AppTable from '@ui/display/table/Table';
import { Badge } from '@ui/primitives/badge';
import { Skeleton } from '@ui/primitives/skeleton';
import { Megaphone } from 'lucide-react';
import Image from 'next/image';
import { useLocale, useTranslations } from 'next-intl';
import AdsBudget from '@/features/ads/AdsBudget';
import AdsEntitySummary from '@/features/ads/AdsEntitySummary';
import {
  formatAdMoney,
  formatAdRate,
  formatAdRoas,
  formatMetaConstant,
} from '@/features/ads/ads-manager.helpers';
import type {
  AdsEntityRow,
  AdsEntityTableProps,
} from '@/features/ads/props/ads-manager.props';

const SIDEBAR_KINDS = {
  ad: 'asset',
  adset: 'record',
  campaign: 'campaign',
} as const;

export default function AdsEntityTable({
  account,
  getDrillDownHref,
  hasListError,
  isFiltered,
  isListLoading,
  isResultsLoading,
  level,
  onRetry,
  rows,
  writeScope,
}: AdsEntityTableProps) {
  const translate = useTranslations('pages.adsManager');
  const locale = useLocale();

  function resultColumn(
    key: 'spend' | 'impressions' | 'clicks' | 'ctr' | 'conversions' | 'roas',
    format: (value: number) => string,
  ): TableColumn<AdsEntityRow> {
    const read = (insights: UnifiedInsights | undefined) => insights?.[key];
    return {
      className: 'text-right tabular-nums',
      header: translate(`columns.${key}`),
      key,
      render: ({ insights }) => {
        if (isResultsLoading) return <Skeleton className="ml-auto h-4 w-12" />;
        const value = read(insights);
        return value === undefined ? '—' : format(value);
      },
      sortValue: ({ insights }) => read(insights) ?? 0,
    };
  }

  const columns: TableColumn<AdsEntityRow>[] = [
    {
      className: 'min-w-48',
      header: translate('columns.name'),
      key: 'name',
      render: ({ creative, name }) => {
        const thumbnail = creative?.thumbnailUrl ?? creative?.imageUrl;
        return thumbnail ? (
          <span className="flex items-center gap-3">
            <Image
              alt=""
              className="size-10 shrink-0 rounded object-cover"
              height={40}
              src={thumbnail}
              unoptimized
              width={40}
            />
            {name}
          </span>
        ) : (
          name
        );
      },
      sortValue: (row) => row.name,
    },
    {
      header: translate('columns.status'),
      key: 'status',
      render: ({ status }) => (
        <Badge status={status}>{formatMetaConstant(status)}</Badge>
      ),
    },
    ...(level === 'ad'
      ? []
      : [
          {
            className: 'whitespace-nowrap text-right tabular-nums',
            header: translate('columns.budget'),
            key: 'budget',
            render: (row: AdsEntityRow) => (
              <AdsBudget currency={account.currency} level={level} row={row} />
            ),
            sortValue: (row: AdsEntityRow) =>
              row.dailyBudget ?? row.lifetimeBudget ?? 0,
          },
        ]),
    resultColumn('spend', (value) =>
      formatAdMoney(value, account.currency, locale),
    ),
    resultColumn('impressions', formatFullNumber),
    resultColumn('clicks', formatFullNumber),
    resultColumn('ctr', (value) => formatAdRate(value, locale)),
    resultColumn('conversions', formatFullNumber),
    resultColumn('roas', (value) => formatAdRoas(value, locale)),
  ];

  return (
    <AppTable<AdsEntityRow>
      ariaLabel={translate(`levels.${level}`)}
      columns={columns}
      empty={
        isFiltered
          ? undefined
          : { icon: Megaphone, title: translate(`empty.${level}`) }
      }
      emptyLabel={translate(isFiltered ? 'empty.filtered' : `empty.${level}`)}
      error={
        hasListError ? { onRetry, title: translate('errors.list') } : undefined
      }
      getRowKey={(row) => row.id}
      getRowLink={
        level === 'ad'
          ? undefined
          : (row) => ({
              href: getDrillDownHref(row) ?? '',
              label: translate(
                level === 'campaign' ? 'openAdSets' : 'openAds',
                { name: row.name },
              ),
            })
      }
      isLoading={isListLoading}
      items={rows}
      key={`${account.platform}:${account.id}:${account.loginCustomerId ?? ''}:${level}`}
      rowSidebar={{
        getId: (row) => row.id,
        getSubtitle: (row) => formatMetaConstant(row.status),
        getTitle: (row) => row.name,
        kind: SIDEBAR_KINDS[level],
        render: (row) => (
          <AdsEntitySummary
            account={account}
            drillDownHref={getDrillDownHref(row)}
            level={level}
            row={row}
            writeScope={writeScope}
          />
        ),
      }}
    />
  );
}
