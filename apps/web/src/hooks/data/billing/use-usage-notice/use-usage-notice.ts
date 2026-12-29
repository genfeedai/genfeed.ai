'use client';

import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { useViewerTimeZone } from '@genfeedai/hooks/ui/use-viewer-time-zone/use-viewer-time-zone';
import type { UsageShare } from '@genfeedai/props/ui/feedback/usage-bar.props';
import { useTranslations } from 'next-intl';

/**
 * The sentences about a plan's limit: which one it is, how much is used and
 * when it resets. Null without a plan, where there is no limit to name.
 */
export function useUsageLimitText({ percent, period, resetAt }: UsageShare) {
  const translate = useTranslations('ui.usageLimit');
  const timeZone = useViewerTimeZone();

  if (!period) {
    return null;
  }

  // A plan that is ending has no reset date, so nothing promises one.
  // Weeks start at any hour, so a weekly limit also says the time.
  const date = formatShortDate(resetAt, {
    hasTime: period === 'week',
    timeZone,
  });

  return {
    limitResets: date ? translate('limitResets', { date, period }) : null,
    next: translate('next'),
    reached: translate('reached', { period }),
    reachedLabel: translate('reachedLabel', { period }),
    resets: date ? translate('resets', { date }) : null,
    used: translate('used', { percent: percent ?? 0, period }),
  };
}

/**
 * The one notice for usage that is running out or used up, or null while there
 * is nothing to say. Every screen that warns about usage reads it from here.
 */
export function useUsageNotice(
  usage: UsageShare,
): { label: string; message: string } | null {
  const translate = useTranslations('ui.creditsStatus');
  const limit = useUsageLimitText(usage);

  if (usage.status === 'empty') {
    return limit
      ? {
          label: limit.reachedLabel,
          message: [limit.reached, limit.resets, limit.next]
            .filter(Boolean)
            .join(' '),
        }
      : { label: translate('outLabel'), message: translate('outMessage') };
  }

  if (usage.status === 'low') {
    return {
      label: translate('lowLabel'),
      // With extra usage left it is not the plan's limit that runs out.
      message:
        limit && !usage.hasExtraUsage
          ? [limit.used, limit.resets].filter(Boolean).join(' ')
          : translate('lowMessage'),
    };
  }

  return null;
}
