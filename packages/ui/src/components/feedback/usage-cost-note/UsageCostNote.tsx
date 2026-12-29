'use client';

import { getUsageCostNotice } from '@genfeedai/contracts/constants';
import type { UsageCostNoteProps } from '@genfeedai/props/ui/feedback/usage-cost-note.props';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';

/**
 * Metered jobs state the maximum before submission. Fixed quotes retain
 * their existing low-balance and large-spend notices.
 */
export default function UsageCostNote({
  credits,
  maximumCredits,
  isEstimate,
  remaining,
  className,
}: UsageCostNoteProps) {
  const translate = useTranslations('ui.usageCostNote');
  const notice = getUsageCostNotice(maximumCredits ?? credits, remaining);
  const showBounds =
    typeof credits === 'number' &&
    credits > 0 &&
    typeof maximumCredits === 'number' &&
    maximumCredits >= credits;
  const showEstimate =
    isEstimate && !showBounds && typeof credits === 'number' && credits > 0;
  if (!notice && !showBounds && !showEstimate) {
    return null;
  }

  return (
    <InlineMessage
      as="span"
      className={className}
      size="xs"
      tone={notice?.kind === 'notEnough' ? 'error' : 'muted'}
    >
      {showBounds && translate('bounds', { maximum: maximumCredits })}
      {showEstimate && translate('workflowEstimate', { estimate: credits })}
      {(showBounds || showEstimate) && notice ? ' ' : null}
      {notice &&
        (notice.kind === 'notEnough'
          ? translate('notEnough')
          : translate('large', { percent: notice.percent }))}
    </InlineMessage>
  );
}
