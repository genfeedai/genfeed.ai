'use client';

import { getUsageCostNotice } from '@genfeedai/contracts/constants';
import type { UsageCostNoteProps } from '@genfeedai/props/ui/feedback/usage-cost-note.props';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';

/**
 * The cost line beside a Generate button. Ordinary jobs show nothing; a job
 * that takes a large share of what is left, or more than is left, says so
 * without a credit number.
 */
export default function UsageCostNote({
  credits,
  remaining,
  isEstimate = false,
  className,
}: UsageCostNoteProps) {
  const translate = useTranslations('ui.usageCostNote');
  const notice = getUsageCostNotice(credits, remaining);
  if (!notice) {
    return null;
  }

  return (
    <InlineMessage
      as="span"
      className={className}
      size="xs"
      tone={notice.kind === 'notEnough' && !isEstimate ? 'error' : 'muted'}
    >
      {notice.kind === 'notEnough'
        ? translate(isEstimate ? 'notEnoughEstimate' : 'notEnough')
        : translate(isEstimate ? 'largeEstimate' : 'large', {
            percent: notice.percent,
          })}
    </InlineMessage>
  );
}
