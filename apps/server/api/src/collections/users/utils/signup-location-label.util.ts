import type { ISignupIpLocation } from '@genfeedai/contracts/interfaces';

/** "City, Region, Country" without repeats, or null when nothing is known. */
export function formatSignupLocation(
  location: ISignupIpLocation | null | undefined,
): string | null {
  if (!location) return null;
  const label = [...new Set([location.city, location.region, location.country])]
    .filter(Boolean)
    .join(', ');
  return label || null;
}
