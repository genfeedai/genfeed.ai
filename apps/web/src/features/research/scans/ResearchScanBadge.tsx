'use client';

import type { ResearchScanStatus } from '@genfeedai/contracts/interfaces';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { isWeeklyScanWindow } from './research-scan-window';

/**
 * How many scans an organization has left in one library. Both research pages
 * show it in their header so a person knows what a scan costs before they
 * spend it. A library with no limit shows that instead of a count. It is quiet
 * text beside the scan button, and turns to a warning once none are left.
 */
export default function ResearchScanBadge({
  status,
}: {
  status: ResearchScanStatus | undefined;
}) {
  const translate = useTranslations('pages.adsResearch.scans.badge');

  if (!status) {
    return null;
  }

  if (!status.limit || status.remaining === null) {
    return (
      <span
        className="whitespace-nowrap text-xs text-muted-foreground"
        data-testid="research-scan-badge"
      >
        {translate('unlimited')}
      </span>
    );
  }

  const values = {
    remaining: status.remaining,
    total: status.limit.maxScans,
  };

  return (
    <InlineMessage
      as="span"
      className="whitespace-nowrap"
      data-testid="research-scan-badge"
      role="none"
      size="xs"
      tone={status.remaining === 0 ? 'warning' : 'muted'}
    >
      {isWeeklyScanWindow(status.limit)
        ? translate('leftWeek', values)
        : translate('leftDay', values)}
    </InlineMessage>
  );
}
