import {
  formatPlatformLabel,
  readPublishApprovalMethod,
} from '@genfeedai/contracts';
import { DefinitionList } from '@genfeedai/ui';
import { getBrowserTimezone } from '@helpers/formatting/timezone/timezone.helper';
import { formatAccountHandle } from '@helpers/publisher/connected-account.helper';
import DateTimePicker from '@ui/primitives/date-time-picker';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import type { ReviewPanelItem } from '@/props/publishing/review-panel-item.props';
import type { ReviewDraftDetailsProps } from '@/props/publishing/review-queue.props';
import ReviewAssignmentPanel from './ReviewAssignmentPanel';
import { ReviewDetailRow, ReviewDetailSection } from './ReviewDetailSection';
import ReviewHistoryPanel from './ReviewHistoryPanel';
import ReviewLineagePanel from './ReviewLineagePanel';
import ReviewPublishOutcomePanel from './ReviewPublishOutcomePanel';
import { formatReviewItemStatus } from './review-item.helpers';
import { formatReviewDate } from './review-schedule.helpers';

/** The Details tab: where the draft goes, who decides, where it came from. */
export default function ReviewDraftDetails({
  canChange,
  hasDatePicker,
  isActioning,
  onAssign,
  onPlanChange,
  onUnassign,
  piece,
  plan,
}: ReviewDraftDetailsProps) {
  const translate = useTranslations('pages.publishing.review');
  const item: ReviewPanelItem = piece.item;
  const { publishApproval } = item;
  const reviewEvents = (item.reviewEvents ?? []).toSorted((left, right) =>
    right.reviewedAt.localeCompare(left.reviewedAt),
  );
  const { approvalCount = 0, refusalCount = 0 } =
    piece.run.learningSignals ?? {};
  const networks = plan
    ? [
        ...new Set(
          plan.picked.length > 0
            ? plan.picked.map((account) => account.platform)
            : [plan.network],
        ),
      ].flatMap((network) => formatPlatformLabel(network) ?? [])
    : [];
  const notChosen = (
    <InlineMessage as="span" role="none" tone="warning">
      {translate('target.notChosen')}
    </InlineMessage>
  );

  return (
    <div className="flex min-h-0 flex-col">
      {plan ? (
        <ReviewDetailSection title={translate('target.title')}>
          <DefinitionList className="text-sm">
            <ReviewDetailRow
              label={translate('target.network')}
              value={networks.length > 0 ? networks.join(', ') : notChosen}
            />
            <ReviewDetailRow
              label={translate('target.accounts')}
              value={
                plan.picked.length > 0
                  ? [
                      // One handle on several networks is named once.
                      ...new Set(
                        plan.picked.map(
                          (account) =>
                            formatAccountHandle(account.externalHandle) ??
                            account.label ??
                            account.externalName ??
                            formatPlatformLabel(account.platform),
                        ),
                      ),
                    ].join(', ')
                  : notChosen
              }
            />
            {canChange ? null : (
              <ReviewDetailRow
                label={translate('target.time')}
                value={
                  plan.scheduledDate
                    ? formatReviewDate(plan.scheduledDate)
                    : translate('detail.notScheduled')
                }
              />
            )}
          </DefinitionList>
          {canChange && hasDatePicker ? (
            <DateTimePicker
              isDisabled={isActioning}
              label={translate('target.time')}
              onChange={(date) => {
                if (date) onPlanChange({ scheduledDate: date.toISOString() });
              }}
              timezone={getBrowserTimezone()}
              value={plan.scheduledDate ?? ''}
            />
          ) : null}
        </ReviewDetailSection>
      ) : null}

      <ReviewDetailSection title={translate('detail.assignee')}>
        <ReviewAssignmentPanel
          isActioning={isActioning}
          item={item}
          onAssign={(_itemId, assigneeId) => onAssign(assigneeId)}
          onUnassign={onUnassign}
        />
      </ReviewDetailSection>

      <ReviewDetailSection title={translate('detail.draft')}>
        <DefinitionList className="text-sm">
          <ReviewDetailRow
            label={translate('detail.created')}
            value={formatReviewDate(item.createdAt)}
          />
          <ReviewDetailRow
            label={translate('detail.state')}
            value={formatReviewItemStatus(item, translate)}
          />
          <ReviewDetailRow
            label={translate('gate.score')}
            value={
              item.gateOverallScore === undefined
                ? undefined
                : `${item.gateOverallScore}/100`
            }
          />
        </DefinitionList>
        {(item.gateReasons?.length ?? 0) > 0 ? (
          <ul className="list-disc space-y-1.5 pl-4 text-sm leading-5 text-foreground/80">
            {item.gateReasons?.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : null}
        {approvalCount + refusalCount === 0 ? null : (
          <p className="text-xs text-muted-foreground">
            {translate('queue.learningSignals', {
              approvals: approvalCount,
              refusals: refusalCount,
            })}
          </p>
        )}
      </ReviewDetailSection>

      {item.prompt?.trim() && item.prompt.trim() !== item.caption?.trim() ? (
        <ReviewDetailSection title={translate('detail.prompt')}>
          <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
            {item.prompt}
          </p>
        </ReviewDetailSection>
      ) : null}

      <ReviewLineagePanel item={item} />

      {publishApproval ? (
        <ReviewDetailSection title={translate('approval.title')}>
          <DefinitionList className="text-sm">
            <ReviewDetailRow
              label={translate('approval.status')}
              value={translate(`approvalStatus.${publishApproval.status}`)}
            />
            <ReviewDetailRow
              label={translate('approvalHistory.method')}
              value={translate(
                `approvalMethod.${readPublishApprovalMethod(publishApproval.provenance)}`,
              )}
            />
          </DefinitionList>
          {publishApproval.invalidationReason ? (
            <InlineMessage role="none" size="xs" tone="warning">
              {publishApproval.invalidationReason}
            </InlineMessage>
          ) : null}
        </ReviewDetailSection>
      ) : null}

      <ReviewPublishOutcomePanel item={item} />

      <ReviewHistoryPanel reviewEvents={reviewEvents} />

      {item.reviewFeedback ? (
        <ReviewDetailSection title={translate('detail.savedNotes')}>
          <p className="whitespace-pre-wrap text-sm leading-6 text-foreground/80">
            {item.reviewFeedback}
          </p>
        </ReviewDetailSection>
      ) : null}
    </div>
  );
}
