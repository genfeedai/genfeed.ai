'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import TableRowSummary from '@ui/display/table/TableRowSummary';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { ExternalLink } from 'lucide-react';
import Image from 'next/image';
import { useLocale, useTranslations } from 'next-intl';
import AdsBudget from '@/features/ads/AdsBudget';
import AdsEntityActions from '@/features/ads/AdsEntityActions';
import {
  formatAdMoney,
  formatAdRate,
  formatAdRoas,
  formatMetaConstant,
  getAdsManagerUrl,
} from '@/features/ads/ads-manager.helpers';
import type { AdsEntitySummaryProps } from '@/features/ads/props/ads-manager.props';

/** Everything known about one campaign, ad set or ad, beside the table. */
export default function AdsEntitySummary({
  account,
  drillDownHref,
  level,
  row,
  writeScope,
}: AdsEntitySummaryProps) {
  const translate = useTranslations('pages.adsManager');
  const locale = useLocale();
  const { creative, insights } = row;
  const creativeImage = creative?.imageUrl ?? creative?.thumbnailUrl;
  const money = (amount: number | undefined) =>
    amount === undefined
      ? undefined
      : formatAdMoney(amount, account.currency, locale);
  const count = (amount: number | undefined) =>
    amount === undefined ? undefined : formatFullNumber(amount);
  const date = (value: string | undefined) =>
    value ? formatShortDate(value, { hasTime: false }) : undefined;

  return (
    <TableRowSummary
      badges={
        <Badge status={row.status}>{formatMetaConstant(row.status)}</Badge>
      }
      facts={[
        {
          id: 'budget',
          label: translate('columns.budget'),
          value:
            level === 'ad' ? undefined : (
              <AdsBudget currency={account.currency} level={level} row={row} />
            ),
        },
        {
          id: 'objective',
          label: translate('facts.objective'),
          value: row.objective && formatMetaConstant(row.objective),
        },
        {
          id: 'optimization',
          label: translate('facts.optimization'),
          value:
            row.optimizationGoal && formatMetaConstant(row.optimizationGoal),
        },
        {
          id: 'starts',
          label: translate('facts.starts'),
          value: date(row.startDate),
        },
        {
          id: 'ends',
          label: translate('facts.ends'),
          value: date(row.endDate),
        },
        {
          id: 'spend',
          label: translate('columns.spend'),
          value: money(insights?.spend),
        },
        {
          id: 'impressions',
          label: translate('columns.impressions'),
          value: count(insights?.impressions),
        },
        {
          id: 'reach',
          label: translate('columns.reach'),
          value:
            account.platform === AdsPlatform.META
              ? (count(insights?.reach) ?? '—')
              : undefined,
        },
        {
          id: 'clicks',
          label: translate('columns.clicks'),
          value: count(insights?.clicks),
        },
        {
          id: 'ctr',
          label: translate('columns.ctr'),
          value: insights && formatAdRate(insights.ctr, locale),
        },
        {
          id: 'costPerClick',
          label: translate('facts.costPerClick'),
          value: insights?.clicks ? money(insights.cpc) : undefined,
        },
        {
          id: 'conversions',
          label: translate('columns.conversions'),
          value: count(insights?.conversions),
        },
        {
          id: 'costPerConversion',
          label: translate('facts.costPerConversion'),
          value: insights?.conversions ? money(insights.cpa) : undefined,
        },
        {
          id: 'roas',
          label: translate('columns.roas'),
          value:
            insights?.roas === undefined
              ? undefined
              : formatAdRoas(insights.roas, locale),
        },
        {
          id: 'headline',
          label: translate('facts.headline'),
          value: creative?.title,
        },
        {
          id: 'text',
          label: translate('facts.text'),
          value: creative?.body,
        },
        {
          id: 'link',
          label: translate('facts.link'),
          value: creative?.linkUrl,
        },
      ]}
      openHref={drillDownHref}
      openLabel={translate(level === 'campaign' ? 'viewAdSets' : 'viewAds')}
    >
      {creativeImage ? (
        <div className="relative aspect-square overflow-hidden rounded-lg bg-muted">
          <Image
            alt={translate('creativeAlt', { name: row.name })}
            className="object-contain"
            fill
            sizes="400px"
            src={creativeImage}
            unoptimized
          />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {writeScope ? (
          <AdsEntityActions
            account={account}
            key={`${writeScope.platform}:${writeScope.credentialId}:${writeScope.adAccountId}:${writeScope.loginCustomerId ?? ''}:${level}:${row.id}`}
            level={level}
            row={row}
            scope={writeScope}
          />
        ) : null}
        <Button
          asChild
          icon={<ExternalLink aria-hidden="true" className="size-3.5" />}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        >
          <a
            href={getAdsManagerUrl(account.platform, level, account.id, row.id)}
            rel="noreferrer"
            target="_blank"
          >
            {translate('openInPlatform', {
              manager: translate(`managers.${account.platform}`),
            })}
          </a>
        </Button>
      </div>
    </TableRowSummary>
  );
}
