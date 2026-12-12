import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
  ComponentSize,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { Button } from '@ui/primitives/button';
import { Flame, SquarePen, TrendingUp } from 'lucide-react';
import type { ReactElement } from 'react';

interface TrendingTopicsCardProps {
  action: AgentUiActionOf<'trending_topics_card'>;
  onCreatePost?: (trend: { id: string; label: string }) => void;
}

export function TrendingTopicsCard({
  action,
  onCreatePost,
}: TrendingTopicsCardProps): ReactElement {
  const trends = action.trends ?? [];

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <Flame className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold">
          {action.title || 'Trending Topics'}
        </h3>
      </div>

      {action.description && (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      )}

      {trends.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          No trending topics found
        </p>
      ) : (
        <div className="space-y-1.5">
          {trends.map((trend) => (
            <Card
              bodyClassName="flex-row items-center justify-between"
              key={trend.id}
              padding={CardPadding.SM}
              variant={CardVariant.INSET}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <TrendingUp className="size-3.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {trend.label}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {trend.platform && (
                      <PlatformBadge
                        platform={trend.platform}
                        size={ComponentSize.SM}
                      />
                    )}
                    {trend.score != null && (
                      <span className="text-2xs text-muted-foreground">
                        Score: {trend.score}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <Button
                variant={ButtonVariant.WARNING}
                size={ButtonSize.XS}
                withWrapper={false}
                onClick={() =>
                  onCreatePost?.({ id: trend.id, label: trend.label })
                }
                className="ml-2 shrink-0"
              >
                <SquarePen className="size-3.5" />
                Create Post
              </Button>
            </Card>
          ))}
        </div>
      )}
    </Card>
  );
}
