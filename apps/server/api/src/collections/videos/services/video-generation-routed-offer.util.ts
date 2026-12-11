import { HttpException, HttpStatus } from '@nestjs/common';

/** A quote prices one reviewed contract; a changed contract needs a fresh quote. */
export function assertRoutedOfferCurrent(
  registration: {
    endpoint?: string | null;
    reviewedProviderContractVersion?: string | null;
  },
  target: { endpoint: string },
  quoteRateVersion: string | null | undefined,
): void {
  const version =
    'rateVersion' in target
      ? (target as { rateVersion?: string }).rateVersion
      : quoteRateVersion;
  if (
    registration.reviewedProviderContractVersion !== version ||
    registration.endpoint !== target.endpoint
  )
    throw new HttpException(
      'Provider contract changed. Request a fresh quote.',
      HttpStatus.CONFLICT,
    );
}
