import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { isCloudDeployment } from '@genfeedai/config/deployment';
import { CardGap, CardPadding, CardVariant } from '@genfeedai/contracts';
import { ONBOARDING_JOURNEY_TOTAL_CREDITS } from '@genfeedai/contracts/types/onboarding-journey';
import Card from '@ui/card/Card';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Progress } from '@ui/primitives/progress';
import { ChevronRight, CircleCheck, Rocket } from 'lucide-react';
import type { ReactElement } from 'react';

interface OnboardingChecklistCardProps {
  action: AgentUiActionOf<'onboarding_checklist_card'>;
}

export function OnboardingChecklistCard({
  action,
}: OnboardingChecklistCardProps): ReactElement {
  const items = action.checklist ?? [];
  const completedCount = items.filter((item) => item.isCompleted).length;
  const totalCount = items.length;
  const progressPercent =
    action.completionPercent ??
    (totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0);
  // This card is rendered inline from a tool result and receives no deployment
  // context, so it resolves the cloud-only credit economy itself.
  const isCreditRewardsVisible = isCloudDeployment();
  const journeyEarnedCredits =
    action.journeyEarnedCredits ?? action.earnedCredits ?? 0;
  const totalJourneyCredits =
    action.totalJourneyCredits ?? ONBOARDING_JOURNEY_TOTAL_CREDITS;
  const totalVisibleCredits =
    action.totalOnboardingCreditsVisible ?? totalJourneyCredits;

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <Rocket className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold">
          {action.title || 'Getting Started'}
        </h3>
      </div>

      {action.description && (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      )}

      {isCreditRewardsVisible && (
        <Card
          className="mb-3"
          gap={CardGap.NONE}
          padding={CardPadding.SM}
          variant={CardVariant.INSET}
        >
          <div className="space-y-2 text-xs text-muted-foreground">
            <div className="flex items-center justify-between">
              <span>Journey unlocked</span>
              <span className="font-semibold text-foreground">
                {journeyEarnedCredits}/{totalJourneyCredits}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Total visible</span>
              <span className="font-semibold text-foreground">
                {totalVisibleCredits}
              </span>
            </div>
          </div>
        </Card>
      )}

      <div className="mb-3">
        <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {completedCount} of {totalCount} completed
          </span>
          <span>{progressPercent}%</span>
        </div>
        <Progress value={progressPercent} />
      </div>

      {/* Checklist items */}
      <div className="space-y-1.5">
        {items.map((item) => (
          <div
            key={item.id}
            className={`flex items-center justify-between p-2 ${
              item.isCompleted ? 'bg-muted/50' : 'bg-muted'
            }`}
          >
            <div className="flex items-center gap-2">
              <CircleCheck
                className={`size-4 shrink-0 ${
                  item.isCompleted ? 'text-success' : 'text-muted-foreground/40'
                }`}
              />
              <span
                className={`text-xs ${
                  item.isCompleted
                    ? 'text-muted-foreground line-through'
                    : 'font-medium text-foreground'
                }`}
              >
                {item.label}
              </span>
              {isCreditRewardsVisible && (
                <InlineMessage as="span" role="none" size="xs" tone="warning">
                  +{item.rewardCredits ?? 0}
                </InlineMessage>
              )}
            </div>
            {!item.isCompleted && item.ctaHref && (
              <a
                href={item.ctaHref}
                className="flex items-center gap-0.5 text-2xs font-medium text-primary hover:underline"
              >
                {item.ctaLabel || 'Start'}
                <ChevronRight className="size-3.5" />
              </a>
            )}
          </div>
        ))}
      </div>

      {completedCount === totalCount && totalCount > 0 && (
        <div className="mt-3 bg-primary/10 p-2 text-center text-xs font-medium text-primary  ">
          All done! You are ready to go.
        </div>
      )}
    </Card>
  );
}
