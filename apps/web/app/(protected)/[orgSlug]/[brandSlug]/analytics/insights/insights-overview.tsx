'use client';

import { ButtonSize, ButtonVariant, CardTone } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { memo } from 'react';
import { InsightListCard } from '@/features/analytics/components/insights';
import { useInsights } from '@/hooks/data/analytics/use-insights/use-insights';
import type { InsightsOverviewProps } from '@/props/analytics/insights.props';
import SocialIntelligenceInbox from './social-intelligence-inbox';

const InsightsOverview = memo(function InsightsOverview({
  brandId: propBrandId,
  className,
}: InsightsOverviewProps) {
  const translate = useTranslations('pages.analytics.insights');

  const {
    brandId: scopedBrandId,
    organizationId,
    pageScope,
  } = useCollectionScope();
  const brandId = propBrandId || scopedBrandId;

  const {
    insights,
    isLoading,
    status,
    unavailableReason,
    markInsightRead,
    dismissInsight,
    refresh,
  } = useInsights({
    brandId,
    enabled: !!propBrandId || pageScope !== 'org',
    isReady: !!brandId,
  });

  return (
    <div className={cn('space-y-6', className)}>
      {status === 'unavailable' ? (
        <Card tone={CardTone.WARNING}>
          <div role="status" className="space-y-1">
            <InlineMessage role="none" tone="warning">
              {translate('analyticsInsightsUnavailable')}
            </InlineMessage>
            <InlineMessage role="none" tone="muted">
              {unavailableReason}
            </InlineMessage>
            <Button
              label={translate('retry')}
              onClick={() => void refresh()}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            />
          </div>
        </Card>
      ) : null}

      <SocialIntelligenceInbox
        brandId={brandId}
        organizationId={organizationId}
      />

      <InsightListCard
        insights={insights}
        isLoading={isLoading}
        onMarkRead={markInsightRead}
        onDismiss={dismissInsight}
      />
    </div>
  );
});

export default InsightsOverview;
