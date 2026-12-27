'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import type { AdsRecommendationActionProps } from '@/features/ads/props/ads-recommendations.props';
import { useAdsEntityChanges } from '@/features/ads/use-ads-entity-changes';

/** Carries out one recommendation, after a confirmation. */
export default function AdsRecommendationAction({
  account,
  label,
  recommendation,
  scope,
}: AdsRecommendationActionProps) {
  const { changeDailyBudget, pause } = useAdsEntityChanges(scope);
  return (
    <Button
      ariaLabel={`${label}: ${recommendation.row.name}`}
      label={label}
      onClick={() =>
        recommendation.kind === 'pause'
          ? pause(recommendation.level, recommendation.row)
          : changeDailyBudget(recommendation, account.currency)
      }
      size={ButtonSize.SM}
      variant={ButtonVariant.SECONDARY}
    />
  );
}
