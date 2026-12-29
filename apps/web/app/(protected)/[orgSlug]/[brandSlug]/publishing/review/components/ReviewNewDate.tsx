import { ButtonVariant } from '@genfeedai/contracts';
import { getBrowserTimezone } from '@helpers/formatting/timezone/timezone.helper';
import { Button } from '@ui/primitives/button';
import DateTimePicker from '@ui/primitives/date-time-picker';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ReviewNewDateProps } from '@/props/publishing/review-queue.props';
import { DOUBLE_PRESS_MS } from '../useHeldDecision';
import { useReviewKeys } from '../useReviewKeys';
import ReviewKeyHint from './ReviewKeyHint';
import { getNextSameTime } from './review-schedule.helpers';

/** Asks when a late piece goes out instead, with a date already filled in. */
export default function ReviewNewDate({
  buttonClassName,
  isApproveBlocked,
  isDisabled,
  onApprove,
  onCancel,
  plannedDate,
}: ReviewNewDateProps) {
  const translate = useTranslations('pages.publishing.review');
  const [date, setDate] = useState<Date | null>(() =>
    getNextSameTime(plannedDate),
  );
  const [askedAt] = useState(() => Date.now());
  const canApprove = !isDisabled && !isApproveBlocked && date !== null;
  const approve = () => {
    // The second half of a double press is not an answer to this question.
    if (!canApprove || Date.now() - askedAt < DOUBLE_PRESS_MS) return;
    onApprove(date.toISOString());
  };
  const keysRef = useReviewKeys({ a: approve, escape: onCancel });

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end" ref={keysRef}>
      <DateTimePicker
        className="flex-1"
        isDisabled={isDisabled}
        label={translate('late.newDate')}
        onChange={setDate}
        timezone={getBrowserTimezone()}
        value={date ?? ''}
      />
      <div className="flex justify-end gap-2">
        <Button
          className={buttonClassName}
          isDisabled={isDisabled}
          label={translate('decision.cancel')}
          onClick={onCancel}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        />
        <Button
          action="publishing.review-approve"
          className={buttonClassName}
          icon={<Check className="size-4" />}
          isDisabled={!canApprove}
          onClick={approve}
          withWrapper={false}
        >
          {translate('decision.approve')}
          <ReviewKeyHint keyName="A" />
        </Button>
      </div>
    </div>
  );
}
