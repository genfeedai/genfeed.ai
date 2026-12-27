import {
  ButtonSize,
  ButtonVariant,
  ReviewRejectionReason,
} from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Textarea } from '@ui/primitives/textarea';
import { ArrowRight, Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import BrandRuleProposals from '@/components/brand-rules/BrandRuleProposals';
import type { ReviewDecisionBarProps } from '@/props/publishing/review-queue.props';

const REFUSAL_REASONS = [
  ReviewRejectionReason.OFF_VOICE,
  ReviewRejectionReason.WEAK_IDEA,
  ReviewRejectionReason.WRONG_FACTS,
  ReviewRejectionReason.WEAK_VISUAL,
] as const;

/** A thumb needs 44px on a phone; a pointer does not. */
const TOUCH_CLASS = 'h-11 sm:h-9';

/**
 * The decision, always in reach under the piece. Refusing asks why with one
 * tap, because the reason is what the next drafts can learn from.
 */
export default function ReviewDecisionBar({
  approveLink,
  canDecide,
  hasFeedback,
  isBusy,
  onApprove,
  onNext,
  onPrevious,
  onRefuse,
  onRequestChanges,
  status,
}: ReviewDecisionBarProps) {
  const translate = useTranslations('pages.publishing.review');
  const [step, setStep] = useState<'decide' | 'why' | 'note' | 'changes'>(
    'decide',
  );
  const [note, setNote] = useState('');
  // A rule save and a decision both rewrite the brand's voice profile, so a
  // decision waits until the save the reviewer just started has finished.
  const [isSavingRule, setIsSavingRule] = useState(false);
  const isDisabled = isBusy || isSavingRule;
  const isWriting = step === 'note' || step === 'changes';
  const trimmedNote = note.trim();

  return (
    <div
      className="sticky bottom-0 z-10 mt-auto border-t border-border bg-background py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      data-testid="review-decision-bar"
    >
      {step === 'decide' ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            ariaLabel={translate('queue.previous')}
            className={TOUCH_CLASS}
            icon={<ChevronLeft className="size-4" />}
            isDisabled={!onPrevious}
            onClick={onPrevious}
            size={ButtonSize.ICON}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
          <Button
            ariaLabel={translate('queue.next')}
            className={TOUCH_CLASS}
            icon={<ChevronRight className="size-4" />}
            isDisabled={!onNext}
            onClick={onNext}
            size={ButtonSize.ICON}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
          {canDecide ? (
            <>
              {hasFeedback ? (
                <Button
                  className={`${TOUCH_CLASS} ml-auto`}
                  isDisabled={isDisabled}
                  label={translate('decision.requestChanges')}
                  onClick={() => setStep('changes')}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
              ) : null}
              <div
                className={`flex w-full gap-2 sm:w-auto ${hasFeedback ? '' : 'sm:ml-auto'}`}
              >
                <Button
                  className={`${TOUCH_CLASS} flex-1 sm:flex-none`}
                  icon={<X className="size-4" />}
                  isDisabled={isDisabled}
                  label={translate('decision.reject')}
                  onClick={() => (hasFeedback ? setStep('why') : onRefuse({}))}
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                />
                {approveLink ? (
                  <Button
                    asChild
                    className={`${TOUCH_CLASS} flex-1 sm:flex-none`}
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
                    className={`${TOUCH_CLASS} flex-1 sm:flex-none`}
                    icon={<Check className="size-4" />}
                    isDisabled={isDisabled}
                    label={translate('decision.approve')}
                    onClick={onApprove}
                    withWrapper={false}
                  />
                )}
              </div>
            </>
          ) : status ? (
            <p className="ml-auto text-sm text-muted-foreground">{status}</p>
          ) : null}
        </div>
      ) : null}

      {step === 'why' ? (
        <fieldset className="flex flex-wrap items-center gap-2">
          <legend className="float-left mr-2 w-full text-sm font-medium text-foreground sm:w-auto">
            {translate('decision.why')}
          </legend>
          {REFUSAL_REASONS.map((reason) => (
            <Button
              className={TOUCH_CLASS}
              isDisabled={isDisabled}
              key={reason}
              label={translate(`decision.reasons.${reason}`)}
              onClick={() => onRefuse({ reason })}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            />
          ))}
          <Button
            className={TOUCH_CLASS}
            isDisabled={isDisabled}
            label={translate(`decision.reasons.${ReviewRejectionReason.OTHER}`)}
            onClick={() => setStep('note')}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          />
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
