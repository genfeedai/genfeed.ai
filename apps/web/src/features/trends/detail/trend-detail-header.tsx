'use client';

import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import type { TrendItem } from '@props/trends/trends-page.props';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { Button } from '@ui/primitives/button';
import { PLATFORM_CONFIGS } from '@ui-constants/platform.constant';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';

type TrendDetailHeaderProps = {
  backHref: string;
  trend: TrendItem;
  onBack: () => void;
};

export default function TrendDetailHeader({
  backHref: _backHref,
  trend,
  onBack,
}: TrendDetailHeaderProps) {
  const translate = useTranslations('pages.analytics.trends.detail');
  const platformConfig = PLATFORM_CONFIGS[trend.platform];

  return (
    <div className="space-y-3">
      <Button
        label={translate('backToTrends')}
        variant={ButtonVariant.GHOST}
        size={ButtonSize.SM}
        icon={<ArrowLeft className="size-4" />}
        onClick={onBack}
      />
      <div className="flex items-center gap-3">
        {platformConfig && (
          <PlatformBadge
            platform={trend.platform}
            showLabel={false}
            size={ComponentSize.LG}
          />
        )}
        <div>
          <div className="flex items-center gap-2 text-sm text-foreground/60">
            <span className="uppercase tracking-label font-semibold">
              {platformConfig?.label || trend.platform}
            </span>
            <span>•</span>
            <span>{translate('trendingTopic')}</span>
          </div>
          <h2 className="text-2xl font-semibold">{trend.topic}</h2>
        </div>
      </div>
    </div>
  );
}
