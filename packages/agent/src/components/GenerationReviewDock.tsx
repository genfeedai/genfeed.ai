import { CardPadding, CardVariant } from '@genfeedai/contracts';
import type { IconType } from '@genfeedai/contracts/interfaces/ui/icon.interface';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';

interface GenerationReviewDockProps {
  Icon: IconType;
  children: ReactNode;
  error?: string | null;
  /** The agent is revising the review, or another action holds the thread. */
  isUpdating: boolean;
  title: string;
}

/**
 * A generation review that waits on the prompt bar. The prompt bar is the
 * comment field: a comment changes this review, and Generate or Decline moves
 * it into the conversation.
 */
export function GenerationReviewDock({
  Icon,
  children,
  error,
  isUpdating,
  title,
}: GenerationReviewDockProps): ReactElement {
  const translate = useTranslations('agent.generationActionCard.dock');

  return (
    <div className="pb-2" data-testid="generation-review-dock">
      <Card
        className="w-full"
        padding={CardPadding.SM}
        variant={CardVariant.BORDERED}
      >
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Icon className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
              {title}
            </span>
            <Badge variant="secondary">
              {translate(isUpdating ? 'updating' : 'waiting')}
            </Badge>
          </div>
          {children}
          {error ? (
            <InlineMessage size="xs" tone="error">
              {error}
            </InlineMessage>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
