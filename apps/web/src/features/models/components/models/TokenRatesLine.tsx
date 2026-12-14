import { formatProviderUsd } from '@/features/models/helpers/format-provider-usd.helper';
import type { TokenRatesLineProps } from '@/features/models/props/models.props';

/** Vendor input and output rates of a text model billed per token. */
export default function TokenRatesLine({
  inputCostPerMillionTokens,
  labels,
  outputCostPerMillionTokens,
}: TokenRatesLineProps) {
  return (
    <p>
      {labels.inputOutput}{' '}
      {formatProviderUsd(inputCostPerMillionTokens, labels.unresolved)} /{' '}
      {formatProviderUsd(outputCostPerMillionTokens, labels.unresolved)}{' '}
      {labels.perMillionTokens}
    </p>
  );
}
