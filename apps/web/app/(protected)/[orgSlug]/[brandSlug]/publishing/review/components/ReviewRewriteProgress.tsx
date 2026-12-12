import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
  TurboRewriteJobStatus,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Progress } from '@ui/primitives/progress';
import { Sparkles, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReviewRewriteProgressProps } from '@/props/publishing/review-rewrite-progress.props';

/**
 * In-page progress for a background batch rewrite. The rest of the Review page
 * stays usable while it runs; rows refresh as their captions land.
 */
export default function ReviewRewriteProgress({
  isCancelling,
  job,
  onCancel,
}: ReviewRewriteProgressProps) {
  const translate = useTranslations('common.turboRewrite');
  const total = job.itemIds.length;
  const handled = job.completedItemIds.length + job.failedItems.length;
  const isQueued = job.status === TurboRewriteJobStatus.QUEUED;

  return (
    <Card
      padding={CardPadding.SM}
      gap={CardGap.SM}
      bodyClassName="flex flex-col"
      variant={CardVariant.DEFAULT}
    >
      <div className="flex flex-row flex-wrap items-center justify-between gap-2">
        <InlineMessage
          className="flex items-center gap-1.5"
          size="xs"
          tone="muted"
        >
          <Sparkles className="size-3.5" />
          {isCancelling
            ? translate('cancelling')
            : isQueued
              ? translate('queued')
              : translate('progressCount', { handled, total })}
        </InlineMessage>
        <Button
          isDisabled={isCancelling}
          onClick={onCancel}
          size={ButtonSize.XS}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          <Square className="size-3.5" />
          {translate('cancel')}
        </Button>
      </div>
      <Progress
        aria-label={translate('progressCount', { handled, total })}
        value={total ? Math.round((handled / total) * 100) : 0}
      />
    </Card>
  );
}
