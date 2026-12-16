'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatAdMoney } from '@/features/ads/ads-manager.helpers';
import type { AdsBudgetProps } from '@/features/ads/props/ads-manager.props';

/** A budget sits on the campaign or on its ad sets; say where when it's not here. */
export default function AdsBudget({ currency, level, row }: AdsBudgetProps) {
  const translate = useTranslations('pages.adsManager.budget');
  const locale = useLocale();
  if (row.dailyBudget)
    return translate('daily', {
      amount: formatAdMoney(row.dailyBudget, currency, locale),
    });
  if (row.lifetimeBudget)
    return translate('lifetime', {
      amount: formatAdMoney(row.lifetimeBudget, currency, locale),
    });
  return (
    <span className="text-muted-foreground">
      {translate(level === 'campaign' ? 'onAdSets' : 'onCampaign')}
    </span>
  );
}
