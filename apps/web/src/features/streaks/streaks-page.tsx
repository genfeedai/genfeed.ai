'use client';

import { CardPadding, CardTone, CardVariant } from '@genfeedai/contracts';
import { STREAK_CELEBRATION_EVENT } from '@services/engagement/streak-events';
import Card from '@ui/card/Card';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import { Badge } from '@ui/primitives/badge';
import { Skeleton } from '@ui/primitives/skeleton';
import { Flame, Gift, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import CreationHeatmap from '@/components/analytics/creation-heatmap/CreationHeatmap';
import StreakCelebrationBurst from '@/features/streaks/components/feedback/streak-celebration/StreakCelebrationBurst';
import { rewardLabel } from '@/features/streaks/reward-label';
import { useStreak } from '@/hooks/data/streaks/use-streak/use-streak';

export default function StreaksPage() {
  const { calendar, isLoading, streak } = useStreak();
  const [isCelebrating, setIsCelebrating] = useState(false);
  // use-effect-audit: ignore subscribes to browser events
  useEffect(() => {
    const handleCelebration = (_event: Event) => {
      setIsCelebrating(true);
      window.setTimeout(() => setIsCelebrating(false), 1600);
    };

    window.addEventListener(
      STREAK_CELEBRATION_EVENT,
      handleCelebration as EventListener,
    );
    return () =>
      window.removeEventListener(
        STREAK_CELEBRATION_EVENT,
        handleCelebration as EventListener,
      );
  }, []);

  const currentStreak = streak?.currentStreak ?? 0;
  const longestStreak = streak?.longestStreak ?? 0;
  const streakFreezes = streak?.streakFreezes ?? 0;
  const nextMilestone = streak?.nextMilestone;
  const milestoneStates = streak?.milestoneStates ?? [];
  const badgeMilestones = streak?.badgeMilestones ?? [];

  const showMilestones =
    isLoading || badgeMilestones.length > 0 || milestoneStates.length > 0;
  const completed =
    milestoneStates.length > 0 &&
    milestoneStates.every((milestone) => milestone.isAchieved);
  const heroTitle =
    streak?.status === 'broken_recently'
      ? `Your ${streak.lastBrokenStreak ?? 0}-day streak ended.`
      : currentStreak > 0
        ? `${currentStreak}-day streak and climbing.`
        : 'Start your first daily creation streak.';

  return (
    <div className="flex w-full flex-col gap-6">
      <section className="relative overflow-hidden">
        <StreakCelebrationBurst isVisible={isCelebrating} />
        <h1 className="sr-only">{heroTitle}</h1>

        <MetricCardGrid columns={4}>
          <MetricCard
            isLoading={isLoading}
            label="Current streak"
            appearance="inline"
            size="sm"
            value={currentStreak}
          />
          <MetricCard
            isLoading={isLoading}
            label="Longest streak"
            appearance="inline"
            size="sm"
            value={longestStreak}
          />
          <MetricCard
            isLoading={isLoading}
            label="Freezes"
            appearance="inline"
            size="sm"
            value={streakFreezes}
          />
          <MetricCard
            isLoading={isLoading}
            label="Next milestone"
            appearance="inline"
            size="sm"
            value={
              nextMilestone ? `${nextMilestone.days}` : completed ? 'Done' : '—'
            }
          />
        </MetricCardGrid>
      </section>

      <section
        className={
          showMilestones
            ? 'grid items-start gap-4 lg:grid-cols-[1.4fr_0.9fr]'
            : 'w-full'
        }
      >
        <Card
          padding={CardPadding.LG}
          aria-label="Creation heatmap, last 90 days"
          role="group"
        >
          <CreationHeatmap calendar={calendar} isLoading={isLoading} />
        </Card>

        {showMilestones && (
          <Card padding={CardPadding.LG}>
            {isLoading ? (
              <div
                className="space-y-3"
                data-testid="streaks-milestones-skeleton"
              >
                <Skeleton className="h-16 rounded-card" />
                <Skeleton className="h-16 rounded-card" />
                <Skeleton className="h-16 rounded-card" />
              </div>
            ) : (
              <>
                {badgeMilestones.length > 0 && (
                  <div className="mb-4 flex flex-wrap gap-2">
                    {badgeMilestones.map((milestone) => (
                      <Badge key={milestone} variant="success">
                        <Gift className="size-3.5" />
                        {milestone}-day badge
                      </Badge>
                    ))}
                  </div>
                )}

                <div className="space-y-3">
                  {milestoneStates.map((milestone) => (
                    <Card
                      key={milestone.days}
                      variant={CardVariant.INSET}
                      tone={
                        milestone.isAchieved
                          ? CardTone.SUCCESS
                          : milestone.isNext
                            ? CardTone.WARNING
                            : undefined
                      }
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-lg font-semibold text-foreground">
                              {milestone.days} days
                            </span>
                            {milestone.days === 7 ? (
                              <ShieldCheck className="size-4 text-muted-foreground" />
                            ) : milestone.rewardCredits > 0 ? (
                              <Gift className="size-4 text-muted-foreground" />
                            ) : (
                              <Flame className="size-4 text-muted-foreground" />
                            )}
                          </div>
                          <p className="mt-1 text-sm text-foreground/70">
                            {rewardLabel(milestone)}
                          </p>
                        </div>

                        <Badge
                          variant={
                            milestone.isAchieved
                              ? 'success'
                              : milestone.isNext
                                ? 'warning'
                                : 'secondary'
                          }
                        >
                          {milestone.isAchieved
                            ? 'Unlocked'
                            : milestone.isNext
                              ? 'Next'
                              : 'Locked'}
                        </Badge>
                      </div>
                    </Card>
                  ))}
                </div>
              </>
            )}
          </Card>
        )}
      </section>
    </div>
  );
}
