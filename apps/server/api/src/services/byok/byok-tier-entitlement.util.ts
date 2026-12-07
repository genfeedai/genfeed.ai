import { isByokBarredTier } from '@genfeedai/pricing';
import { ForbiddenException } from '@nestjs/common';

/** Bring-your-own-key starts at Pro: refuse a known tier that excludes it. */
export function assertTierIncludesByok(tier: string | null | undefined): void {
  if (isByokBarredTier(tier)) {
    throw new ForbiddenException(
      'Bring-your-own-key is included from the Pro plan. Upgrade your plan to connect provider keys.',
    );
  }
}
