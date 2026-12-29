'use client';

import type { IIngredientPerformance } from '@genfeedai/contracts/interfaces';
import { tierVariant } from '@genfeedai/helpers/analytics/outlier-badges.helper';
import { formatOutlierMultiple } from '@helpers/formatting/format/format.helper';
import { Badge } from '@ui/primitives/badge';
import { TrendingUp } from 'lucide-react';
import { useTranslations } from 'next-intl';

/**
 * Marks an asset that was used in a winning post, with how far the post beat
 * its account's usual result. An asset without one shows nothing, so a missing
 * badge never reads as a bad result.
 */
export default function IngredientPerformanceBadge({
  isOverMedia = false,
  performance,
}: {
  /** On top of a picture the tier colours are unreadable; use the overlay. */
  isOverMedia?: boolean;
  performance: IIngredientPerformance | null | undefined;
}) {
  const translate = useTranslations('pages.library.performance');

  if (!performance) {
    return null;
  }

  const multiple = formatOutlierMultiple(performance.ratio);

  return (
    <Badge
      aria-label={translate(`description.${performance.signal}`, { multiple })}
      icon={<TrendingUp aria-hidden="true" className="size-3.5" />}
      value={translate(`badge.${performance.signal}`, { multiple })}
      variant={isOverMedia ? 'overlay' : tierVariant(performance.tier)}
    />
  );
}
