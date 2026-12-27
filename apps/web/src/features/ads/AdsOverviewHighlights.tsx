'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import AppTable from '@ui/display/table/Table';
import { useLocale, useTranslations } from 'next-intl';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import AdsEntityName from '@/features/ads/AdsEntityName';
import {
  formatAdMoney,
  formatAdRate,
  MIN_RANKED_IMPRESSIONS,
} from '@/features/ads/ads-manager.helpers';
import { toAccountQuery } from '@/features/ads/ads-overview.helpers';
import type {
  AdsOverviewAd,
  AdsOverviewHighlightsProps,
} from '@/features/ads/props/ads-overview.props';

/** The ads people click most and least. */
export default function AdsOverviewHighlights({
  ads,
  range,
}: AdsOverviewHighlightsProps) {
  const translate = useTranslations('pages.adsManager');
  const locale = useLocale();
  const { href } = useOrgUrl();

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {(['strongest', 'weakest'] as const).map((group) => (
        <WorkspaceSurface
          description={translate('overview.highlights.basis', {
            minimum: formatFullNumber(MIN_RANKED_IMPRESSIONS),
          })}
          framed={false}
          key={group}
          title={translate(`overview.highlights.${group}`)}
        >
          <AppTable<AdsOverviewAd>
            ariaLabel={translate(`overview.highlights.${group}`)}
            columns={[
              {
                className: 'min-w-40',
                header: translate('columns.name'),
                key: 'name',
                render: ({ entry, row }) => (
                  <AdsEntityName
                    detail={entry.account.name || entry.account.id}
                    row={row}
                  />
                ),
                sortable: false,
              },
              {
                className: 'text-right tabular-nums',
                header: translate('columns.ctr'),
                key: 'ctr',
                render: ({ row }) =>
                  row.insights ? formatAdRate(row.insights.ctr, locale) : '—',
                sortable: false,
              },
              {
                className: 'text-right tabular-nums',
                header: translate('columns.spend'),
                key: 'spend',
                render: ({ entry, row }) =>
                  row.insights
                    ? formatAdMoney(
                        row.insights.spend,
                        entry.account.currency,
                        locale,
                      )
                    : '—',
                sortable: false,
              },
            ]}
            emptyLabel={translate('overview.highlights.empty')}
            getRowKey={({ entry, row }) => `${entry.key}:${row.id}`}
            getRowLink={({ entry, row }) => ({
              href: `${href(APP_ROUTES.ADS.CREATIVES)}?${toAccountQuery(entry, { range, sort: 'ctr' })}`,
              label: translate('overview.openCreatives', { name: row.name }),
            })}
            items={ads[group]}
          />
        </WorkspaceSurface>
      ))}
    </div>
  );
}
