import { readPublishApprovalMethod } from '@genfeedai/contracts';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionTerm,
} from '@genfeedai/ui';
import { DATE_FORMATS } from '@helpers/formatting/date/date.helper';
import {
  formatDateInTimezone,
  getBrowserTimezone,
} from '@helpers/formatting/timezone/timezone.helper';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { ReviewPanelItem } from '@/props/publishing/review-panel-item.props';
import type { ReviewDraftDetailsProps } from '@/props/publishing/review-queue.props';
import ReviewAssignmentPanel from './ReviewAssignmentPanel';
import ReviewHistoryPanel from './ReviewHistoryPanel';
import ReviewLineagePanel from './ReviewLineagePanel';
import ReviewPublishOutcomePanel from './ReviewPublishOutcomePanel';
import { formatReviewItemStatus } from './review-item.helpers';

function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <div className="space-y-3 border-b border-border px-4 py-4 last:border-b-0">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {children}
    </div>
  );
}

/** Everything recorded about a draft beyond what its reader will see. */
export default function ReviewDraftDetails({
  isActioning,
  onAssign,
  onUnassign,
  piece,
}: ReviewDraftDetailsProps) {
  const translate = useTranslations('pages.publishing.review');
  const item: ReviewPanelItem = piece.item;
  const browserTimezone = getBrowserTimezone();
  const formatDate = (value: string) =>
    formatDateInTimezone(value, browserTimezone, DATE_FORMATS.DISPLAY_DATETIME);
  const formattedCreatedDate = formatDate(item.createdAt);
  const formattedScheduledDate = item.scheduledDate
    ? formatDate(item.scheduledDate)
    : null;
  const statusLabel = formatReviewItemStatus(item, translate);
  const reviewEvents = (item.reviewEvents ?? []).toSorted((left, right) =>
    right.reviewedAt.localeCompare(left.reviewedAt),
  );
  const { approvalCount = 0, refusalCount = 0 } =
    piece.run.learningSignals ?? {};

  return (
    <div className="flex min-h-0 flex-col">
      {approvalCount + refusalCount === 0 ? null : (
        <p className="px-4 pb-4 text-xs text-muted-foreground">
          {translate('queue.learningSignals', {
            approvals: approvalCount,
            refusals: refusalCount,
          })}
        </p>
      )}
      <Section title={translate('detail.assignee')}>
        <ReviewAssignmentPanel
          isActioning={isActioning}
          item={item}
          onAssign={(_itemId, assigneeId) => onAssign(assigneeId)}
          onUnassign={onUnassign}
        />
      </Section>

      <Section title={translate('detail.title')}>
        <DefinitionList className="text-sm">
          <div className="flex items-start justify-between gap-4">
            <DefinitionTerm>{translate('detail.created')}</DefinitionTerm>
            <DefinitionDetail variant="value">
              {formattedCreatedDate}
            </DefinitionDetail>
          </div>
          <div className="flex items-start justify-between gap-4">
            <DefinitionTerm>{translate('detail.scheduled')}</DefinitionTerm>
            <DefinitionDetail variant="value">
              {formattedScheduledDate ?? translate('detail.notScheduled')}
            </DefinitionDetail>
          </div>
          <div className="flex items-start justify-between gap-4">
            <DefinitionTerm>{translate('detail.postDraft')}</DefinitionTerm>
            <DefinitionDetail variant="value">
              {item.postId
                ? translate('detail.draftLinked')
                : translate('detail.noDraftLinked')}
            </DefinitionDetail>
          </div>
          <div className="flex items-start justify-between gap-4">
            <DefinitionTerm>{translate('detail.state')}</DefinitionTerm>
            <DefinitionDetail variant="value">{statusLabel}</DefinitionDetail>
          </div>
        </DefinitionList>
      </Section>

      <Section title={translate('approval.title')}>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('approval.description')}
        </p>
        <DefinitionList className="mt-3 text-sm">
          <div className="flex items-start justify-between gap-4">
            <DefinitionTerm>{translate('approval.version')}</DefinitionTerm>
            <DefinitionDetail variant="value">
              {item.publishApproval?.artifactVersionPinId ??
                item.versionPinId ??
                translate('approval.pinnedOnApproval')}
            </DefinitionDetail>
          </div>
          <div className="flex items-start justify-between gap-4">
            <DefinitionTerm>{translate('approval.destination')}</DefinitionTerm>
            <DefinitionDetail variant="value">
              {item.publishApproval?.destinations
                .map((destination) => destination.platform)
                .join(', ') ??
                item.platform ??
                translate('approval.notSelected')}
            </DefinitionDetail>
          </div>
          <div className="flex items-start justify-between gap-4">
            <DefinitionTerm>{translate('approval.timing')}</DefinitionTerm>
            <DefinitionDetail variant="value">
              {item.publishApproval?.scheduleIntent.kind === 'scheduled'
                ? formattedScheduledDate
                : item.publishApproval?.scheduleIntent.kind === 'immediate'
                  ? translate('approval.publishNow')
                  : (formattedScheduledDate ??
                    translate('approval.requiresConfirmation'))}
            </DefinitionDetail>
          </div>
          <div className="flex items-start justify-between gap-4">
            <DefinitionTerm>{translate('approval.policy')}</DefinitionTerm>
            <DefinitionDetail variant="value">
              {item.publishApproval
                ? `${item.publishApproval.policy.id} v${item.publishApproval.policy.version}`
                : 'version-bound-publish-v1'}
            </DefinitionDetail>
          </div>
          <div className="flex items-start justify-between gap-4">
            <DefinitionTerm>{translate('approval.status')}</DefinitionTerm>
            <DefinitionDetail variant="value">
              {item.publishApproval?.status ??
                translate('approval.awaitingTypedApproval')}
            </DefinitionDetail>
          </div>
          {item.publishApproval ? (
            <div className="flex items-start justify-between gap-4">
              <DefinitionTerm>
                {translate('approvalHistory.method')}
              </DefinitionTerm>
              <DefinitionDetail variant="value">
                {translate(
                  `approvalMethod.${readPublishApprovalMethod(item.publishApproval.provenance)}`,
                )}
              </DefinitionDetail>
            </div>
          ) : null}
        </DefinitionList>
        {item.publishApproval?.invalidationReason ? (
          <InlineMessage className="mt-2" role="none" size="xs" tone="warning">
            {item.publishApproval.invalidationReason}
          </InlineMessage>
        ) : null}
      </Section>

      {item.prompt?.trim() && item.prompt.trim() !== item.caption?.trim() ? (
        <Section title={translate('detail.prompt')}>
          <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
            {item.prompt}
          </p>
        </Section>
      ) : null}

      <ReviewLineagePanel item={item} />

      {(item.gateOverallScore !== undefined ||
        (item.gateReasons?.length ?? 0) > 0) && (
        <Section title={translate('gate.title')}>
          <DefinitionList className="text-sm">
            <div className="flex items-start justify-between gap-4">
              <DefinitionTerm>{translate('gate.score')}</DefinitionTerm>
              <DefinitionDetail variant="value">
                {item.gateOverallScore !== undefined
                  ? `${item.gateOverallScore}/100`
                  : translate('gate.notRecorded')}
              </DefinitionDetail>
            </div>
          </DefinitionList>
          {(item.gateReasons?.length ?? 0) > 0 ? (
            <ul className="mt-3 space-y-1.5 text-sm text-foreground/80">
              {item.gateReasons?.map((reason) => (
                <li key={`${item.id}-${reason}`} className="leading-5">
                  {/* ui-guard-allow:meta-line-separator -- a list bullet, not a meta line */}
                  · {reason}
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
      )}

      <ReviewPublishOutcomePanel
        browserTimezone={browserTimezone}
        item={item}
      />

      <ReviewHistoryPanel
        browserTimezone={browserTimezone}
        reviewEvents={reviewEvents}
      />

      {item.reviewFeedback ? (
        <Section title={translate('detail.savedNotes')}>
          <p className="whitespace-pre-wrap text-sm leading-6 text-foreground/80">
            {item.reviewFeedback}
          </p>
        </Section>
      ) : null}
    </div>
  );
}
