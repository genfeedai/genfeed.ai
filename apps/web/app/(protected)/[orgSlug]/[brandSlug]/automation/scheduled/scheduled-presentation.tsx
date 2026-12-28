'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import type {
  ScheduledItem,
  ScheduledItemProps,
} from '@/features/automation/props/scheduled.props';
import { describeCadence } from '@/features/workflows/components/schedule/schedule-cadence';
import { buildAgentThreadHref } from '@/lib/navigation/operator-shell';

/** The `AgentRunFrequency` values, as keys of `pages.automation.scheduled.frequency`. */
const FREQUENCY_KEYS: Readonly<Record<string, string>> = {
  daily: 'daily',
  every_6_hours: 'every6Hours',
  twice_daily: 'twiceDaily',
};

export function describeScheduledCadence(
  item: ScheduledItem,
  translate: ReturnType<typeof useTranslations>,
): string {
  if (item.cadence.kind === 'cron') {
    return describeCadence(item.cadence.cron) ?? item.cadence.cron;
  }
  return describeRunFrequency(item.cadence.frequency, translate);
}

/** How often an agent runs, in the words of `pages.automation.scheduled`. */
export function describeRunFrequency(
  frequency: string,
  translate: ReturnType<typeof useTranslations>,
): string {
  const key = FREQUENCY_KEYS[frequency];
  return key ? translate(`frequency.${key}`) : frequency;
}

/** Where a schedule opens; a conversation that has not run yet has no thread to open. */
export function useScheduledItemHref() {
  const { href } = useOrgUrl();
  return (item: ScheduledItem): string | undefined => {
    if (item.kind === 'conversation') {
      return item.threadId
        ? href(buildAgentThreadHref(item.threadId))
        : undefined;
    }
    return href(
      `${
        item.kind === 'workflow'
          ? APP_ROUTES.AUTOMATION.WORKFLOWS
          : APP_ROUTES.AUTOMATION.AGENTS
      }/${item.id}`,
    );
  };
}

export function ScheduledStatusBadge({ item }: ScheduledItemProps) {
  const translate = useTranslations('pages.automation.scheduled');
  return (
    <Badge status={item.status}>{translate(`status.${item.status}`)}</Badge>
  );
}
