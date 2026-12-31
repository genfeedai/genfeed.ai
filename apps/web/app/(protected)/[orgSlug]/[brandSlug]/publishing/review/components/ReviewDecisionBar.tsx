import {
  ButtonSize,
  ButtonVariant,
  REVIEW_REFUSAL_REASONS,
  ReviewRejectionReason,
} from '@genfeedai/contracts';
import { getBrowserTimezone } from '@helpers/formatting/timezone/timezone.helper';
import { Button } from '@ui/primitives/button';
import DateTimePicker from '@ui/primitives/date-time-picker';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Textarea } from '@ui/primitives/textarea';
import { ArrowRight, Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import BrandRuleProposals from '@/components/brand-rules/BrandRuleProposals';
import type { ReviewDecisionBarProps } from '@/props/publishing/review-queue.props';
import { useReviewKeys } from '../useReviewKeys';
import ReviewKeyHint from './ReviewKeyHint';
import ReviewNewDate from './ReviewNewDate';
import { formatReviewDate, isPastDate } from './review-schedule.helpers';

/** A thumb needs 44px on a phone; a pointer does not. */
const TOUCH_CLASS = 'h-11 sm:h-9';

/** Refuse and Approve share the row on a phone and beside a picture. */
const DECISION_CLASS =
  'flex-1 sm:flex-none sm:@2xl/piece:group-data-beside/piece:flex-1';

/**
 * The decision, always in reach under the piece. Refusing asks why with one
 * tap, because the reason is what the next drafts can learn from.
 */
export default function ReviewDecisionBar({
  approveBlockedReason,
  approveLink,
  canDecide,
  hasFeedback,
  isAccountMissing = false,
  isBusy,
  isScheduling = false,
  notice,
  onApprove,
  onDateChange,
  onNext,
  onPrevious,
  onRefuse,
  onRequestChanges,
  plannedDate,
  status,
}: ReviewDecisionBarProps) {
  const translate = useTranslations('pages.publishing.review');
  const [step, setStep] = useState<
    'decide' | 'date' | 'why' | 'note' | 'changes'
  >('decide');
  const [note, setNote] = useState('');
  // A rule save and a decision both rewrite the brand's voice profile, so a
  // decision waits until the save the reviewer just started has finished.
  const [isSavingRule, setIsSavingRule] = useState(false);
  const isDisabled = isBusy || isSavingRule;
  const isWriting = step === 'note' || step === 'changes';
  const trimmedNote = note.trim();
  const canPress = canDecide && !isDisabled;
  const canApprove = canPress && !isAccountMissing && !approveBlockedReason;
  const needsDate = isPastDate(plannedDate) || (isScheduling && !plannedDate);
  const approveLabel = isAccountMissing
    ? translate('target.chooseAccount')
    : needsDate
      ? translate('decision.chooseTime')
      : isScheduling && plannedDate
        ? translate('decision.approveFor', {
            date: formatReviewDate(plannedDate),
          })
        : translate('decision.approve');
  const refuse = () => (hasFeedback ? setStep('why') : onRefuse({}));
  // Read when it is pressed: a piece can come due while it is being read.
  const approve = () =>
    needsDate || isPastDate(plannedDate) ? setStep('date') : onApprove();

  const keysRef = useReviewKeys(
    step === 'decide'
      ? {
          a: canApprove && !approveLink ? approve : undefined,
          j: onNext,
          k: onPrevious,
          r: canPress ? refuse : undefined,
        }
      : step === 'why' && canPress
        ? {
            ...Object.fromEntries(
              REVIEW_REFUSAL_REASONS.map((reason, index) => [
                String(index + 1),
                () => onRefuse({ reason }),
              ]),
            ),
            [String(REVIEW_REFUSAL_REASONS.length + 1)]: () => setStep('note'),
            escape: () => setStep('decide'),
          }
        : {},
  );

  return (
    <div
      className="sticky bottom-0 z-10 mt-auto border-t @2xl/piece:group-data-beside/piece:mt-0 border-border bg-background py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      data-testid="review-decision-bar"
      ref={keysRef}
    >
      {notice}
      {step === 'decide' && canDecide && onDateChange ? (
        <div className="mb-3">
          <DateTimePicker
            isDisabled={isDisabled}
            label={translate('target.time')}
            onChange={(date) => {
              if (date) onDateChange(date.toISOString());
            }}
            timezone={getBrowserTimezone()}
            value={plannedDate ?? ''}
          />
        </div>
      ) : null}
      {step === 'decide' ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            ariaLabel={translate('queue.previous')}
            className={TOUCH_CLASS}
            icon={<ChevronLeft className="size-4" />}
            isDisabled={!onPrevious}
            onClick={onPrevious}
            size={ButtonSize.ICON}
            tooltip={`${translate('queue.previous')} (K)`}
            tooltipPosition="top"
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
          <Button
            ariaLabel={translate('queue.next')}
            className={`${TOUCH_CLASS} mr-auto`}
            icon={<ChevronRight className="size-4" />}
            isDisabled={!onNext}
            onClick={onNext}
            size={ButtonSize.ICON}
            tooltip={`${translate('queue.next')} (J)`}
            tooltipPosition="top"
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
          {canDecide ? (
            <>
              {hasFeedback ? (
                <Button
                  className={TOUCH_CLASS}
                  isDisabled={isDisabled}
                  label={translate('decision.requestChanges')}
                  onClick={() => setStep('changes')}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
              ) : null}
              <div className="flex w-full gap-2 sm:w-auto sm:@2xl/piece:group-data-beside/piece:order-first sm:@2xl/piece:group-data-beside/piece:w-full">
                <Button
                  className={`${TOUCH_CLASS} ${DECISION_CLASS}`}
                  icon={<X className="size-4" />}
                  isDisabled={isDisabled}
                  onClick={refuse}
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                >
                  {translate('decision.reject')}
                  <ReviewKeyHint keyName="R" />
                </Button>
                {approveLink ? (
                  <Button
                    asChild
                    className={`${TOUCH_CLASS} ${DECISION_CLASS}`}
                    withWrapper={false}
                  >
                    <NextLink href={approveLink.href}>
                      {approveLink.label}
                      <ArrowRight className="size-4" />
                    </NextLink>
                  </Button>
                ) : (
                  <Button
                    action="publishing.review-approve"
                    className={`${TOUCH_CLASS} ${DECISION_CLASS}`}
                    icon={<Check className="size-4" />}
                    isDisabled={!canApprove}
                    onClick={approve}
                    withWrapper={false}
                  >
                    {approveLabel}
                    <ReviewKeyHint keyName="A" />
                  </Button>
                )}
              </div>
            </>
          ) : status ? (
            <p className="text-sm text-muted-foreground">{status}</p>
          ) : null}
        </div>
      ) : null}

      {(step === 'decide' || step === 'date') &&
      canDecide &&
      approveBlockedReason ? (
        <InlineMessage className="mt-2 sm:text-right" size="xs" tone="muted">
          {approveBlockedReason}
        </InlineMessage>
      ) : null}

      {step === 'date' ? (
        <ReviewNewDate
          buttonClassName={TOUCH_CLASS}
          isApproveBlocked={Boolean(approveBlockedReason)}
          isDisabled={isDisabled}
          onApprove={onApprove}
          onCancel={() => setStep('decide')}
          plannedDate={plannedDate}
        />
      ) : null}

      {step === 'why' ? (
        <fieldset className="flex flex-wrap items-center gap-2">
          <legend className="float-left mr-2 w-full text-sm font-medium text-foreground sm:w-auto">
            {translate('decision.why')}
          </legend>
          {REVIEW_REFUSAL_REASONS.map((reason, index) => (
            <Button
              className={TOUCH_CLASS}
              isDisabled={isDisabled}
              key={reason}
              onClick={() => onRefuse({ reason })}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              {translate(`decision.reasons.${reason}`)}
              <ReviewKeyHint keyName={String(index + 1)} />
            </Button>
          ))}
          <Button
            className={TOUCH_CLASS}
            isDisabled={isDisabled}
            onClick={() => setStep('note')}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            {translate(`decision.reasons.${ReviewRejectionReason.OTHER}`)}
            <ReviewKeyHint
              keyName={String(REVIEW_REFUSAL_REASONS.length + 1)}
            />
          </Button>
          <Button
            className={`${TOUCH_CLASS} sm:ml-auto`}
            isDisabled={isDisabled}
            label={translate('decision.cancel')}
            onClick={() => setStep('decide')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        </fieldset>
      ) : null}

      {isWriting ? (
        <div className="flex flex-col gap-2">
          <Textarea
            aria-label={translate(
              step === 'note' ? 'decision.refuseNote' : 'decision.changesNote',
            )}
            autoFocus
            className="min-h-20"
            onChange={(event) => setNote(event.target.value)}
            placeholder={translate(
              step === 'note' ? 'decision.refuseNote' : 'decision.changesNote',
            )}
            value={note}
          />
          <BrandRuleProposals onSavingChange={setIsSavingRule} reason={note} />
          <div className="flex justify-end gap-2">
            <Button
              className={TOUCH_CLASS}
              isDisabled={isDisabled}
              label={translate('decision.cancel')}
              onClick={() => setStep('decide')}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
            <Button
              className={TOUCH_CLASS}
              isDisabled={isDisabled || trimmedNote === ''}
              label={translate(
                step === 'note' ? 'decision.reject' : 'decision.sendChanges',
              )}
              onClick={() =>
                step === 'note'
                  ? onRefuse({
                      note: trimmedNote,
                      reason: ReviewRejectionReason.OTHER,
                    })
                  : onRequestChanges(trimmedNote)
              }
              withWrapper={false}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
