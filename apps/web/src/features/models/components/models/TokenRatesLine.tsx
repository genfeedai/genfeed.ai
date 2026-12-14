import { useTranslations } from 'next-intl';
import { formatProviderUsd } from '@/features/models/helpers/format-provider-usd.helper';
import type { TokenRatesLineProps } from '@/features/models/props/models.props';

/** Vendor input and output rates of a text model billed per token. */
export default function TokenRatesLine({
  inputCostPerMillionTokens,
  outputCostPerMillionTokens,
}: TokenRatesLineProps) {
  const t = useTranslations('pages.adminModelPricing');

  return (
    <p>
      {t('inputOutput')}{' '}
      {formatProviderUsd(inputCostPerMillionTokens, t('unresolved'))} /{' '}
      {formatProviderUsd(outputCostPerMillionTokens, t('unresolved'))}{' '}
      {t('perMillionTokens')}
    </p>
  );
}
