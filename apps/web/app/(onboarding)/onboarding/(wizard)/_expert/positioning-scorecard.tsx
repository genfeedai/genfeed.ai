'use client';

import { CardGap, CardPadding, CardVariant } from '@genfeedai/contracts';
import { getExpertPositioningRatingLabel } from '@genfeedai/contracts/constants';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import type { PositioningScorecardProps } from '@/features/onboarding/props/expert-path.props';

export default function PositioningScorecard({
  score,
}: PositioningScorecardProps) {
  const translate = useTranslations('pages.onboarding.expert.positioning');
  const weakest = score.dimensions.find(
    (dimension) => dimension.key === score.weakestDimension,
  );

  return (
    <Card
      className="max-w-2xl"
      gap={CardGap.LG}
      padding={CardPadding.XL}
      variant={CardVariant.INSET}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <Text as="p" variant="eyebrow" size="xs">
          {translate('scoreTitle')}
        </Text>
        <div className="flex items-center gap-3">
          <span className="text-3xl font-semibold tabular-nums text-foreground">
            {translate('scoreOutOf', { score: score.totalScore })}
          </span>
          <Badge variant="outline">
            {getExpertPositioningRatingLabel(score.rating)}
          </Badge>
        </div>
      </div>

      <ul className="space-y-2">
        {score.dimensions.map((dimension) => (
          <li
            key={dimension.key}
            className="flex items-center justify-between gap-4 text-sm"
          >
            <span
              className={
                dimension.key === score.weakestDimension
                  ? 'font-medium text-foreground'
                  : 'text-muted-foreground'
              }
            >
              {dimension.label}
            </span>
            <span className="tabular-nums text-muted-foreground">
              {translate('dimensionScore', { score: dimension.score })}
            </span>
          </li>
        ))}
      </ul>

      {weakest ? (
        <div className="space-y-1 border-t border-border pt-4">
          <p className="text-sm font-medium text-foreground">
            {translate('weakestTitle', { label: weakest.label })}
          </p>
          <p className="text-xs text-muted-foreground">
            {translate('weakestHint')}
          </p>
          <p className="text-sm text-foreground">{weakest.followUpQuestion}</p>
        </div>
      ) : null}
    </Card>
  );
}
