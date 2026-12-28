import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { DATE_FORMATS } from '@helpers/formatting/date/date.helper';
import {
  formatDateInTimezone,
  getBrowserTimezone,
} from '@helpers/formatting/timezone/timezone.helper';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReviewUndoBarProps } from '@/props/publishing/review-queue.props';
import { useReviewKeys } from '../useReviewKeys';
import ReviewKeyHint from './ReviewKeyHint';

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
              date: formatDateInTimezone(
                held.scheduledDate,
                getBrowserTimezone(),
                DATE_FORMATS.DISPLAY_DATETIME,
              ),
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
