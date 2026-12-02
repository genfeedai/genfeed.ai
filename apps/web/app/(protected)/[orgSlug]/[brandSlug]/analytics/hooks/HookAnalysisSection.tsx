import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import type { Props } from '@/features/analytics/props/hook-analysis-section.props';

const REACH_LIMIT = 5;

export default function HookAnalysisSection({ analysisData }: Props) {
  const translate = useTranslations('pages.analytics.hooks');

  const hooksByReach = [...analysisData.hookEffectiveness]
    .sort((left, right) => right.avgViews - left.avgViews)
    .slice(0, REACH_LIMIT);

  return (
    <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card>
        <div className="p-6 space-y-4">
          <h3 className="text-sm font-semibold">
            {translate('topPerformingHookPatterns')}
          </h3>
          <div className="space-y-3">
            {analysisData.topHooks.length > 0 ? (
              analysisData.topHooks.map((hook, idx) => (
                <div
                  key={hook.hook}
                  className="flex items-start gap-3 bg-tertiary p-3"
                >
                  <Badge isSolid className="mt-1">
                    #{idx + 1}
                  </Badge>
                  <div className="space-y-1">
                    <p className="text-sm">{hook.hook}</p>
                    <p className="text-xs text-foreground/60">
                      {translate('avgEngagementPosts', {
                        engagement: formatCompactNumber(hook.avgEngagement),
                        count: hook.postCount,
                      })}
                    </p>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-sm text-foreground/60">
                {translate('noTopHookPatternsDetected')}
              </p>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <div className="p-6 space-y-4">
          <h3 className="text-sm font-semibold">{translate('hooksByReach')}</h3>
          <div className="space-y-3">
            {hooksByReach.length > 0 ? (
              hooksByReach.map((hook) => (
                <div
                  key={hook.hook}
                  className="flex items-center justify-between gap-4 bg-tertiary p-3"
                >
                  <div className="min-w-0">
                    <p className="line-clamp-1 font-medium">{hook.hook}</p>
                    <p className="text-xs text-foreground/60">
                      {translate('postCount', { count: hook.postCount })}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-semibold">
                      {formatCompactNumber(hook.avgViews)}
                    </p>
                    <p className="text-xs text-foreground/60">
                      {translate('avgViews')}
                    </p>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-sm text-foreground/60">
                {translate('noHookReachDataYet')}
              </p>
            )}
          </div>
        </div>
      </Card>
    </section>
  );
}
