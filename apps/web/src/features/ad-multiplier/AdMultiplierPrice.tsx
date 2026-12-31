'use client';

import { AD_MULTIPLIER_MAX_VERSIONS } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useLocale, useTranslations } from 'next-intl';
import { getPriceBreakdown } from '@/features/ad-multiplier/ad-multiplier.util';
import type {
  AdMultiplierPriceProps,
  AdMultiplierSupplier,
} from '@/features/ad-multiplier/props/ad-multiplier.props';

/** What the selection makes and the most it can cost, before anything runs. */
export default function AdMultiplierPrice({
  error,
  isLoading,
  quote,
  versionCount,
  voiceSuppliers,
}: AdMultiplierPriceProps) {
  const translate = useTranslations('pages.adMultiplier');
  const locale = useLocale();
  if (versionCount === 0) {
    return (
      <p className="text-sm text-muted-foreground">{translate('pickFirst')}</p>
    );
  }
  if (versionCount > AD_MULTIPLIER_MAX_VERSIONS) {
    return (
      <InlineMessage role="alert" tone="error">
        {translate('tooMany', {
          count: versionCount,
          max: AD_MULTIPLIER_MAX_VERSIONS,
        })}
      </InlineMessage>
    );
  }
  if (error) {
    return (
      <InlineMessage role="alert" tone="error">
        {error}
      </InlineMessage>
    );
  }
  const hasOwnTranslation = quote?.versions.some(
    ({ billingMode, kind }) => kind === 'translation' && billingMode === 'byok',
  );
  const suppliers: AdMultiplierSupplier[] = [
    ...new Set([
      ...(hasOwnTranslation ? (['HeyGen'] as const) : []),
      ...voiceSuppliers,
    ]),
  ];
  const breakdown = (quote ? getPriceBreakdown(quote) : [])
    .map(({ count, credits, sort }) =>
      translate(`priceParts.${sort}`, { count, credits }),
    )
    .join(' + ');
  return (
    <div aria-busy={isLoading} aria-live="polite" className="min-w-0">
      <p className="text-sm font-semibold tabular-nums">
        {quote
          ? translate('price', { count: versionCount, credits: quote.total })
          : translate('pricing', { count: versionCount })}
      </p>
      <p className="text-xs text-muted-foreground">
        {breakdown ? `${breakdown}. ` : ''}
        {translate('failedIsFree')}
      </p>
      {suppliers.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {translate('ownAccounts', {
            count: suppliers.length,
            suppliers: new Intl.ListFormat(locale).format(suppliers),
          })}
        </p>
      ) : null}
    </div>
  );
}
