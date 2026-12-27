'use client';

import AppTable from '@ui/display/table/Table';
import { useLocale, useTranslations } from 'next-intl';
import AdsEntityName from '@/features/ads/AdsEntityName';
import AdsRecommendationAction from '@/features/ads/AdsRecommendationAction';
import {
  formatAdMoney,
  formatAdRate,
  formatAdRoas,
} from '@/features/ads/ads-manager.helpers';
import type {
  AdsRecommendation,
  AdsRecommendationsTableProps,
} from '@/features/ads/props/ads-recommendations.props';

/** Each recommendation with its reason, and the button that carries it out. */
export default function AdsRecommendationsTable({
  account,
  recommendations,
  writeScope,
}: AdsRecommendationsTableProps) {
  const translate = useTranslations('pages.adsManager');
  const locale = useLocale();
  const money = (amount: number) =>
    formatAdMoney(amount, account.currency, locale);

  function getLabel(item: AdsRecommendation): string {
    return item.kind === 'pause'
      ? translate('actions.pause')
      : translate(`recommendations.${item.kind}.action`, {
          amount: money(item.to),
        });
  }

  function getReason(item: AdsRecommendation): string {
    const { ctr, roas } = item.row.insights;
    if (item.kind === 'pause' && item.accountCtr !== undefined)
      return translate('recommendations.reasons.clicks', {
        account: formatAdRate(item.accountCtr, locale),
        ctr: formatAdRate(ctr, locale),
      });
    return translate(
      `recommendations.reasons.${item.kind === 'raise' ? 'strong' : 'loss'}`,
      { roas: roas === undefined ? '—' : formatAdRoas(roas, locale) },
    );
  }

  return (
    <AppTable<AdsRecommendation>
      ariaLabel={translate('recommendations.title')}
      columns={[
        {
          className: 'min-w-40',
          header: translate('columns.name'),
          key: 'name',
          render: ({ level, parentName, row }) => (
            <AdsEntityName
              detail={translate(`recommendations.levels.${level}`, {
                hasParent: String(Boolean(parentName)),
                parent: parentName ?? '',
              })}
              row={row}
            />
          ),
          sortable: false,
        },
        {
          header: translate('recommendations.columns.action'),
          key: 'kind',
          render: (item) =>
            writeScope ? (
              <AdsRecommendationAction
                account={account}
                label={getLabel(item)}
                recommendation={item}
                scope={writeScope}
              />
            ) : (
              getLabel(item)
            ),
          sortable: false,
        },
        {
          className: 'min-w-64',
          header: translate('recommendations.columns.reason'),
          key: 'reason',
          render: getReason,
          sortable: false,
        },
        {
          className: 'text-right tabular-nums',
          header: translate('columns.spend'),
          key: 'spend',
          render: ({ row }) => money(row.insights.spend),
          sortable: false,
        },
      ]}
      getRowKey={({ level, row }) => `${level}:${row.id}`}
      items={recommendations}
    />
  );
}
