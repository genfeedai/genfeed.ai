'use client';

import { getUsageCostNotice } from '@genfeedai/contracts/constants';
import type { UsageCostNoteProps } from '@genfeedai/props/ui/feedback/usage-cost-note.props';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';

/**
 * Metered jobs state both bounds before submission. Fixed quotes retain
 * their existing low-balance and large-spend notices.
 */
export default function UsageCostNote({
  credits,
  maximumCredits,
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
  if (!notice && !showBounds) {
    return null;
  }

  return (
    <InlineMessage
      as="span"
      className={className}
      size="xs"
      tone={notice?.kind === 'notEnough' ? 'error' : 'muted'}
    >
      {showBounds &&
        translate('bounds', { estimate: credits, maximum: maximumCredits })}
      {showBounds && notice ? ' ' : null}
      {notice &&
        (notice.kind === 'notEnough'
          ? translate('notEnough')
          : translate('large', { percent: notice.percent }))}
    </InlineMessage>
  );
}
