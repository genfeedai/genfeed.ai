'use client';

import { ComponentSize } from '@genfeedai/contracts';
import type { TrendItem } from '@props/trends/trends-page.props';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { PLATFORM_CONFIGS } from '@ui-constants/platform.constant';
import { useTranslations } from 'next-intl';

type TrendDetailHeaderProps = {
  trend: TrendItem;
};

export default function TrendDetailHeader({ trend }: TrendDetailHeaderProps) {
  const translate = useTranslations('pages.analytics.trends.detail');
  const platformConfig = PLATFORM_CONFIGS[trend.platform];

  return (
    <div className="flex items-center gap-3">
      {platformConfig && (
        <PlatformBadge
          platform={trend.platform}
          showLabel={false}
          size={ComponentSize.LG}
        />
      )}
      <div>
        <MetaLine
          as="div"
          className="flex items-center gap-2"
          items={[
            <Text key="platform" variant="eyebrow" color="inherit">
              {platformConfig?.label || trend.platform}
            </Text>,
            <span key="topic">{translate('trendingTopic')}</span>,
          ]}
          size="sm"
        />
        <h2 className="text-2xl font-semibold">{trend.topic}</h2>
      </div>
    </div>
  );
}
