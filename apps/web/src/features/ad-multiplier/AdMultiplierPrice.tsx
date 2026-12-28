'use client';

import { AD_MULTIPLIER_MAX_VERSIONS } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import type { AdMultiplierPriceProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

/** What the selection makes and the most it can cost, before anything runs. */
export default function AdMultiplierPrice({
  error,
  hasNewVoice,
  isLoading,
  quote,
  versionCount,
}: AdMultiplierPriceProps) {
  const translate = useTranslations('pages.adMultiplier');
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
  const isOwnAccountBilled =
    hasNewVoice ||
    quote?.versions.some(({ billingMode }) => billingMode === 'byok');
  return (
    <div aria-busy={isLoading} aria-live="polite" className="min-w-0">
      <p className="text-sm font-semibold tabular-nums">
        {quote
          ? translate('price', { count: versionCount, credits: quote.total })
          : translate('pricing', { count: versionCount })}
      </p>
      <p className="text-xs text-muted-foreground">
        {translate('failedIsFree')}
        {isOwnAccountBilled ? ` ${translate('ownAccounts')}` : ''}
      </p>
    </div>
  );
}
