'use client';

import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import DateText from '@ui/time/DateText';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ScheduledItemProps } from '@/features/automation/props/scheduled.props';
import RunStatusBadge from '@/features/workflows/components/run-inspector/RunStatusBadge';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';
import {
  getPendingApproval,
  getRunPath,
} from '@/features/workflows/utils/workflow-run';

const RECENT_RUNS_LIMIT = 10;

/** The latest runs of a scheduled workflow or agent, each linked to its page. */
export default function ScheduledRecentRuns({ item }: ScheduledItemProps) {
  const translate = useTranslations('common.automation.scheduled.panel');
  const { href } = useOrgUrl();
  // Runs of a conversation are threads, which the run list does not hold.
  const hasRunList = item.kind !== 'conversation';
  const { data: runs, isError } = useAuthedQuery({
    enabled: hasRunList,
    queryFn: (service) =>
      service.listExecutions({
        limit: RECENT_RUNS_LIMIT,
        ...(item.kind === 'workflow'
          ? { workflowId: item.id }
          : { strategyId: item.id }),
      }),
    queryKey: ['workflow-executions', 'schedule', item.kind, item.id],
    service: createWorkflowApiService,
  });

  if (!hasRunList) {
    return (
      <p className="text-sm text-foreground/60">
        {translate(item.threadId ? 'conversationRuns' : 'noRuns')}
      </p>
    );
  }
  if (isError && !runs) {
    return (
      <InlineMessage tone="error">{translate('runsFailed')}</InlineMessage>
    );
  }
  if (!runs) {
    return <Skeleton className="h-24 w-full" />;
  }
  if (runs.length === 0) {
    return <p className="text-sm text-foreground/60">{translate('noRuns')}</p>;
  }

  return (
    <ul className="divide-y divide-border">
      {runs.map((run) => (
        <li key={run.id}>
          <Link
            className="flex items-center justify-between gap-3 rounded-sm py-3 text-sm hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            href={href(getRunPath(run.id))}
          >
            <DateText value={run.createdAt} />
            <RunStatusBadge
              isAwaitingApproval={getPendingApproval(run) !== null}
              status={run.status}
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
