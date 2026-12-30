import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReviewUndoBarProps } from '@/props/publishing/review-queue.props';
import { useReviewKeys } from '../useReviewKeys';
import ReviewKeyHint from './ReviewKeyHint';
import { formatReviewDate } from './review-schedule.helpers';

/** Says what was just decided, for as long as it can be taken back. */
export default function ReviewUndoBar({ held, onUndo }: ReviewUndoBarProps) {
  const translate = useTranslations('pages.publishing.review.undo');
  const keysRef = useReviewKeys({ u: onUndo });
  const count = held.pieces.length;

  return (
    <div
      className="flex items-center gap-3 pb-3"
      data-testid="review-undo-bar"
      ref={keysRef}
    >
      <InlineMessage className="min-w-0 flex-1">
        {held.scheduledDate
          ? translate('approvedFor', {
              date: formatReviewDate(held.scheduledDate),
            })
          : translate(held.action, { count })}
      </InlineMessage>
      <Button
        icon={<Undo2 className="size-3.5" />}
        onClick={onUndo}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
        withWrapper={false}
      >
        {translate('undo')}
        <ReviewKeyHint keyName="U" />
      </Button>
    </div>
  );
}
