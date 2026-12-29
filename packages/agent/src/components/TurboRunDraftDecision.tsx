import { useAgentApiService } from '@genfeedai/agent/components/AgentApiServiceContext';
import type { TurboRunDraftDecisionProps } from '@genfeedai/agent/models/turbo-run-decision.model';
import type { TurboRunItemDecision } from '@genfeedai/agent/services/agent-api.types';
import { useCanApprovePosts } from '@genfeedai/contexts/user/use-can-approve-posts/use-can-approve-posts';
import {
  ButtonSize,
  ButtonVariant,
  normalizeReviewDecision,
  REVIEW_REFUSAL_REASONS,
  ReviewDecision,
  ReviewRejectionReason,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import { getJsonApiErrorMessage } from '@genfeedai/services/core/json-api-error-message';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Textarea } from '@ui/primitives/textarea';
import { Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

function isRefusalReason(value: unknown): value is ReviewRejectionReason {
  return Object.values<unknown>(ReviewRejectionReason).includes(value);
}

/**
 * The decision on one draft, taken where the draft was asked for. It is the
 * same decision, with the same reasons, as on the Approvals page.
 */
export function TurboRunDraftDecision({
  children,
  item: liveItem,
  platformLabel,
  turboRunId,
}: TurboRunDraftDecisionProps): ReactElement {
  const translate = useTranslations('agent.turboRunResultCard');
  const translateApproval = useTranslations('common.postApproval');
  const canApprove = useCanApprovePosts();
  const apiService = useAgentApiService();
  const [step, setStep] = useState<'decide' | 'why' | 'note'>('decide');
  const [note, setNote] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The answer to this decision wins over a poll that left before it.
  const [decidedItem, setDecidedItem] = useState<typeof liveItem | null>(null);
  const item = decidedItem ?? liveItem;
  const decision = normalizeReviewDecision(item.reviewDecision);
  const trimmedNote = note.trim();

  const decide = async (request: TurboRunItemDecision): Promise<void> => {
    if (!apiService || isSending) {
      return;
    }
    setIsSending(true);
    setError(null);
    try {
      const run = await apiService.decideTurboRunItem(
        turboRunId,
        item.id,
        request,
      );
      const decided = run.items?.find((candidate) => candidate.id === item.id);
      if (decided) {
        setDecidedItem(decided);
      }
      setStep('decide');
    } catch (err: unknown) {
      setError(getJsonApiErrorMessage(err, translate('decisionFailed')));
    } finally {
      setIsSending(false);
    }
  };

  if (decision !== ReviewDecision.UNSET) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <InlineMessage className="mr-1" size="xs" tone="muted">
          {decision === ReviewDecision.APPROVED
            ? translate(item.scheduledDate ? 'approved' : 'approvedNoDate')
            : decision === ReviewDecision.REQUEST_CHANGES
              ? translate('changesRequested')
              : isRefusalReason(item.rejectionReason) &&
                  item.rejectionReason !== ReviewRejectionReason.OTHER
                ? translate('refusedBecause', {
                    reason: translate(`reasons.${item.rejectionReason}`),
                  })
                : translate('refused')}
        </InlineMessage>
        {children}
      </div>
    );
  }

  const canDecide =
    apiService !== null && item.status === TurboRunItemStatus.COMPLETED;

  return (
    <div className="space-y-1.5">
      {step === 'decide' ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {canDecide ? (
            <>
              <Button
                ariaLabel={translate('approveAria', {
                  platform: platformLabel,
                })}
                icon={<Check className="size-3.5" />}
                isDisabled={isSending || !canApprove}
                isLoading={isSending}
                label={translate('approve')}
                onClick={() => void decide({ action: 'approve' })}
                size={ButtonSize.SM}
                withWrapper={false}
              />
              <Button
                ariaLabel={translate('refuseAria', { platform: platformLabel })}
                icon={<X className="size-3.5" />}
                isDisabled={isSending}
                label={translate('refuse')}
                onClick={() => setStep('why')}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              />
            </>
          ) : null}
          {children}
        </div>
      ) : null}
      {step === 'decide' && canDecide && !canApprove ? (
        <InlineMessage size="xs" tone="muted">
          {translateApproval('approverOnly')}
        </InlineMessage>
      ) : null}

      {step === 'why' ? (
        <fieldset className="flex flex-wrap items-center gap-1.5">
          <legend className="float-left mr-1 text-xs font-medium text-foreground">
            {translate('why')}
          </legend>
          {REVIEW_REFUSAL_REASONS.map((reason) => (
            <Button
              isDisabled={isSending}
              key={reason}
              label={translate(`reasons.${reason}`)}
              onClick={() =>
                void decide({ action: 'reject', rejectionReason: reason })
              }
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            />
          ))}
          <Button
            isDisabled={isSending}
            label={translate('reasons.other')}
            onClick={() => setStep('note')}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          />
          <Button
            isDisabled={isSending}
            label={translate('cancel')}
            onClick={() => setStep('decide')}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        </fieldset>
      ) : null}

      {step === 'note' ? (
        <div className="space-y-1.5">
          <Textarea
            aria-label={translate('refuseNote')}
            autoFocus
            className="min-h-16"
            onChange={(event) => setNote(event.target.value)}
            placeholder={translate('refuseNote')}
            value={note}
          />
          <div className="flex justify-end gap-1.5">
            <Button
              isDisabled={isSending}
              label={translate('cancel')}
              onClick={() => setStep('decide')}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
            <Button
              isDisabled={isSending || trimmedNote === ''}
              isLoading={isSending}
              label={translate('refuse')}
              onClick={() =>
                void decide({
                  action: 'reject',
                  feedback: trimmedNote,
                  rejectionReason: ReviewRejectionReason.OTHER,
                })
              }
              size={ButtonSize.SM}
              withWrapper={false}
            />
          </div>
        </div>
      ) : null}

      {error ? (
        <InlineMessage size="xs" tone="error">
          {error}
        </InlineMessage>
      ) : null}
    </div>
  );
}
