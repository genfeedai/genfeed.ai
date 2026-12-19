'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { type AgentThread, useAgentChatStore } from '@genfeedai/agent';
import {
  getThreadStatusMeta,
  resolveThreadListPreview,
} from '@genfeedai/agent/components/agent-thread-list.helpers';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { ThreadListStatus } from '@genfeedai/props/ui/lists/thread-list.props';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { ThreadListSubtitle } from '@ui/lists/thread-list/ThreadList';
import { CalendarClock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAgentThreadGroups } from '@/components/workspace-shell/use-agent-thread-groups';
import { buildAgentThreadHref } from '@/lib/navigation/operator-shell';
import type { AppRailPreviewContentProps } from '@/props/ui/app-rail.props';
import type { AppRailPreviewItem } from '@/props/ui/app-rail-preview.props';
import {
  RailPreviewItems,
  RailPreviewLinkRow,
  RailPreviewSection,
  RailPreviewState,
} from './rail-preview-parts';

const SECTION_LIMIT = 3;

function describeStatus(
  thread: AgentThread,
  isLocallyBusy: boolean,
): ThreadListStatus {
  if (thread.status === AgentThreadStatus.ARCHIVED) return 'resolved';
  const meta = getThreadStatusMeta(thread, { isLocallyBusy });
  if (meta?.tone === 'warning') return 'attention';
  if (meta?.tone === 'running') return 'running';
  if (meta?.tone === 'failed') return 'failed';
  return thread.runStatus === 'completed' ? 'done' : 'idle';
}

/** Agent: the threads that need the member, what is running, what is recent. */
export default function AgentRailPreview(_props: AppRailPreviewContentProps) {
  const translate = useTranslations('common.appRail.preview.agent');
  const translateScheduled = useTranslations('common.automation.scheduled');
  const untitled = useTranslations('common.agentThreads')('untitled');
  const { brandId } = useBrand();
  const { brandSlug, href, orgHref } = useOrgUrl();
  const threads = useAgentChatStore((state) => state.threads);
  const { groups, threadUiBusyById } = useAgentThreadGroups(
    threads,
    brandId || null,
    '',
  );
  const toItem = (thread: AgentThread): AppRailPreviewItem => ({
    href: orgHref(buildAgentThreadHref(thread.id)),
    id: thread.id,
    isoDate: thread.lastActivityAt ?? thread.updatedAt,
    status: describeStatus(thread, Boolean(threadUiBusyById[thread.id])),
    subtitle: <ThreadListSubtitle parts={[resolveThreadListPreview(thread)]} />,
    title: thread.title?.trim() || untitled,
  });
  const sections = [
    { items: groups.needsYou, key: 'needsYou' },
    { items: groups.working, key: 'working' },
    { items: groups.readyForReview, key: 'readyForReview' },
    { items: groups.recent, key: 'recent' },
  ] as const;
  // Needs-you first; "recent" only fills a row when nothing else is open.
  const isEmpty = sections.every((section) => section.items.length === 0);
  const schedulesPath = `${APP_ROUTES.AUTOMATION.RUNS}?view=schedules`;
  const scheduledHref = brandSlug
    ? href(schedulesPath)
    : orgHref(schedulesPath);

  return (
    <>
      <RailPreviewState
        emptyLabel={translate('empty')}
        isEmpty={isEmpty}
        isError={false}
        isLoading={false}
      >
        {sections
          .filter((section) => section.items.length > 0)
          .map((section) => (
            <RailPreviewSection
              count={String(section.items.length)}
              key={section.key}
              title={translate(`groups.${section.key}`)}
            >
              <RailPreviewItems
                items={section.items.slice(0, SECTION_LIMIT).map(toItem)}
              />
            </RailPreviewSection>
          ))}
      </RailPreviewState>
      <div className="border-t border-border/60 pt-1">
        <ul>
          <RailPreviewLinkRow
            href={scheduledHref}
            leading={
              <CalendarClock
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
            }
            title={translateScheduled('title')}
          />
        </ul>
      </div>
    </>
  );
}
