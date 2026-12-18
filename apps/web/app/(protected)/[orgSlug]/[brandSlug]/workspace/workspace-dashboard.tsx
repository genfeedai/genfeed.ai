import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardVariant,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  IWorkflowExecution,
  SurfaceSummaryItem,
} from '@genfeedai/contracts/interfaces';
import type { WorkflowExecutionStats } from '@genfeedai/contracts/types';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { Task } from '@services/management/tasks.service';
import Card from '@ui/card/Card';
import CollectionGrid from '@ui/collection/CollectionGrid';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import CollectionSection from '@ui/collection/CollectionSection';
import { SurfaceSummaryStrip } from '@ui/dashboard/SurfaceSummaryStrip';
import { ListRow } from '@ui/lists/list-row/ListRow';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { OverviewTrendsPanel } from '@/components/overview/OverviewTrendsPanel';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import {
  failureMessageKey,
  getExecutionTimestamp,
} from '@/features/home/workflow-run-presentation';
import type {
  DashboardProps,
  ReviewInboxSummary,
} from '@/features/workspace/props/workspace-dashboard.props';
import type { WorkspaceTranslate } from '@/props/workspace/workspace-task.props';
import { WorkspaceTaskRowsSkeleton } from './workspace-task-loading';

const DASHBOARD_ROW_LIMIT = 5;

/** Key under `pages.workspaceOverview.runCards.status` for a run's badge. */
function getRunStatusKey(
  status: WorkflowExecutionStatus,
): 'cancelled' | 'completed' | 'failed' | 'live' | 'queued' {
  switch (status) {
    case WorkflowExecutionStatus.RUNNING:
      return 'live';
    case WorkflowExecutionStatus.PENDING:
      return 'queued';
    case WorkflowExecutionStatus.COMPLETED:
      return 'completed';
    case WorkflowExecutionStatus.FAILED:
      return 'failed';
    case WorkflowExecutionStatus.CANCELLED:
      return 'cancelled';
  }
}

/** Pass a `pages.workspaceOverview.relativeTime`-scoped translate. */
function formatRunTime(
  date: string | null | undefined,
  translate: WorkspaceTranslate,
): string {
  if (!date || Number.isNaN(new Date(date).getTime()))
    return translate('unknown');
  const minutes = Math.floor((Date.now() - new Date(date).getTime()) / 60_000);
  if (minutes < 1) return translate('justNow');
  if (minutes < 60) return translate('minutesAgo', { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return translate('hoursAgo', { hours });
  return translate('daysAgo', { days: Math.floor(hours / 24) });
}

function WorkflowExecutionCard({
  execution,
}: {
  execution: IWorkflowExecution;
}) {
  const { href } = useOrgUrl();
  const isAutomationAvailable = useIsAppAvailable('automation');
  const translate = useTranslations('pages.workspaceOverview.runCards');
  const translateTime = useTranslations('pages.workspaceOverview.relativeTime');
  const common = useTranslations('common');
  const isRunning = execution.status === WorkflowExecutionStatus.RUNNING;
  const statusLabel = translate(`status.${getRunStatusKey(execution.status)}`);

  const label = getWorkflowExecutionLabel(execution);
  const failureMessage =
    execution.status === WorkflowExecutionStatus.FAILED
      ? common(failureMessageKey(execution))
      : undefined;
  const facts = [
    formatRunTime(
      execution.status === WorkflowExecutionStatus.FAILED
        ? getExecutionTimestamp(execution)
        : (execution.startedAt ?? execution.createdAt),
      translateTime,
    ),
    isRunning && execution.progress > 0
      ? translate('progress', { percent: Math.round(execution.progress) })
      : null,
    execution.creditsUsed
      ? translate('credits', {
          credits: execution.creditsUsed.toLocaleString('en-US'),
        })
      : null,
  ];

  return (
    <Card
      variant={CardVariant.DEFAULT}
      gap={CardGap.SM}
      data-testid="workflow-execution-card"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Badge status={execution.status.toLowerCase()}>{statusLabel}</Badge>
          <p className="truncate text-sm font-semibold text-foreground">
            {label}
          </p>
        </div>
        <CollectionItemActions
          primary={
            isAutomationAvailable ? (
              <Button
                asChild
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.XS}
              >
                <Link
                  href={href(`${APP_ROUTES.AUTOMATION.RUNS}/${execution.id}`)}
                  aria-label={translate('openLabel', { label })}
                >
                  {translate('open')}
                </Link>
              </Button>
            ) : undefined
          }
        />
      </div>

      {failureMessage ? (
        <InlineMessage
          className="line-clamp-1"
          role="none"
          size="xs"
          tone="error"
        >
          {failureMessage}
        </InlineMessage>
      ) : null}

      <MetaLine as="p" isTruncated items={facts} />
    </Card>
  );
}

export function DashboardAgentCards({
  activeExecutions,
  executions,
  isLoading = false,
}: {
  activeExecutions: IWorkflowExecution[];
  executions: IWorkflowExecution[];
  isLoading?: boolean;
}) {
  const { href } = useOrgUrl();
  const isAutomationAvailable = useIsAppAvailable('automation');
  const translate = useTranslations('pages.workspaceOverview.runCards');
  const displayExecutions = useMemo(() => {
    const active = activeExecutions.slice(0, 3);
    if (active.length >= 3) return active;

    const recentCompleted = executions
      .filter(
        (execution) =>
          !activeExecutions.some((active) => active.id === execution.id) &&
          execution.status !== WorkflowExecutionStatus.PENDING,
      )
      .slice(0, 3 - active.length);

    return [...active, ...recentCompleted];
  }, [activeExecutions, executions]);

  const isSkeletonVisible = isLoading && displayExecutions.length === 0;

  return (
    <CollectionSection
      actions={
        isAutomationAvailable &&
        (activeExecutions.length > 3 || executions.length > 3) ? (
          <Button
            asChild
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.XS}
          >
            <Link href={href(APP_ROUTES.AUTOMATION.RUNS)}>
              {translate('viewAll')}
            </Link>
          </Button>
        ) : null
      }
      data-testid="dashboard-agents"
      isLoading={isSkeletonVisible}
      itemCount={displayExecutions.length}
      title={translate('title')}
    >
      <CollectionGrid maxColumns={3}>
        {isSkeletonVisible
          ? [
              'agent-run-skeleton-1',
              'agent-run-skeleton-2',
              'agent-run-skeleton-3',
            ].map((key) => (
              <Card key={key} variant={CardVariant.DEFAULT}>
                <WorkspaceTaskRowsSkeleton rows={1} />
              </Card>
            ))
          : displayExecutions.map((execution) => (
              <WorkflowExecutionCard execution={execution} key={execution.id} />
            ))}
      </CollectionGrid>
    </CollectionSection>
  );
}

export function DashboardStatsStrip({
  activeExecutions,
  isExecutionsLoading = false,
  isTasksLoading = false,
  reviewInbox,
  stats,
  workspaceTasks,
}: {
  activeExecutions: IWorkflowExecution[];
  isExecutionsLoading?: boolean;
  isTasksLoading?: boolean;
  reviewInbox: ReviewInboxSummary;
  stats: WorkflowExecutionStats;
  workspaceTasks: Task[];
}) {
  const inProgressTaskCount = workspaceTasks.filter(
    (task) => task.status === 'backlog' || task.status === 'in_progress',
  ).length;
  const items: SurfaceSummaryItem[] = useMemo(
    () => [
      {
        accent: `${stats.active} active, ${activeExecutions.filter((execution) => execution.status === WorkflowExecutionStatus.PENDING).length} queued`,
        isLoading: isExecutionsLoading,
        label: 'Workflows Active',
        value: String(stats.active),
      },
      {
        accent: `${stats.completed} completed, ${stats.failed} failed`,
        isLoading: isTasksLoading,
        label: 'Tasks In Progress',
        value: String(inProgressTaskCount),
      },
      // Credits deliberately omitted: the topbar already carries the live
      // credit balance, and repeating it here read as a duplicate meter.
      {
        accent: `${reviewInbox.approvedCount} approved`,
        label: 'Pending Approvals',
        value: String(reviewInbox.pendingCount),
      },
    ],
    [
      activeExecutions,
      inProgressTaskCount,
      isExecutionsLoading,
      isTasksLoading,
      reviewInbox,
      stats,
    ],
  );

  // `inline`: this is the surface the agent conversation projects, so it is
  // held to the one-row / three-card contract by the component itself.
  return (
    <SurfaceSummaryStrip
      items={items}
      testId="dashboard-stats-strip"
      variant="inline"
    />
  );
}

function formatTaskEventLabel(task: Task): string {
  const latestEvent = task.eventStream?.at(-1);
  if (!latestEvent) {
    return task.status.replaceAll('_', ' ');
  }

  return latestEvent.type.replaceAll('_', ' ');
}

export function DashboardRecentActivity({
  isLoading = false,
  workspaceTasks,
}: {
  isLoading?: boolean;
  workspaceTasks: Task[];
}) {
  const { href } = useOrgUrl();
  const translate = useTranslations('pages.workspaceOverview');
  const translateTime = useTranslations('pages.workspaceOverview.relativeTime');
  const sortedTasks = useMemo(
    () =>
      workspaceTasks
        .toSorted(
          (a, b) =>
            new Date(b.updatedAt ?? b.createdAt ?? 0).getTime() -
            new Date(a.updatedAt ?? a.createdAt ?? 0).getTime(),
        )
        .slice(0, DASHBOARD_ROW_LIMIT),
    [workspaceTasks],
  );

  return (
    <WorkspaceSurface
      aria-busy={isLoading}
      title={translate('recentActivity.title')}
      density="compact"
      className="h-full"
      data-testid="dashboard-recent-activity"
      flush
      actions={
        <Button asChild variant={ButtonVariant.LINK} size={ButtonSize.INLINE}>
          <Link href={href(APP_ROUTES.WORKSPACE.INBOX)}>
            {translate('recentViewAll')}
          </Link>
        </Button>
      }
    >
      {isLoading && sortedTasks.length === 0 ? (
        <WorkspaceTaskRowsSkeleton rows={4} />
      ) : sortedTasks.length > 0 ? (
        <div>
          {sortedTasks.map((task) => {
            const latestEvent = task.eventStream?.at(-1);
            const message =
              typeof latestEvent?.payload?.summary === 'string'
                ? latestEvent.payload.summary
                : typeof latestEvent?.payload?.message === 'string'
                  ? latestEvent.payload.message
                  : task.progress?.message || task.request;

            return (
              <ListRow
                density="compact"
                description={message}
                key={task.id}
                leading={
                  <Badge status={task.status}>
                    {task.status.replaceAll('_', ' ')}
                  </Badge>
                }
                meta={formatTaskEventLabel(task)}
                title={task.title}
                trailing={
                  <span className="text-2xs text-muted-foreground">
                    {formatRunTime(
                      task.updatedAt ?? task.createdAt,
                      translateTime,
                    )}
                  </span>
                }
              />
            );
          })}
        </div>
      ) : (
        <EmptyState title={translate('recentActivity.empty')} />
      )}
    </WorkspaceSurface>
  );
}

export function DashboardRecentTasks({
  isLoading = false,
  workspaceTasks,
}: {
  isLoading?: boolean;
  workspaceTasks: Task[];
}) {
  const { href } = useOrgUrl();
  const translate = useTranslations('pages.workspaceOverview');
  const translateTime = useTranslations('pages.workspaceOverview.relativeTime');
  const sortedTasks = useMemo(
    () =>
      workspaceTasks
        .toSorted(
          (a, b) =>
            new Date(b.updatedAt ?? b.createdAt ?? 0).getTime() -
            new Date(a.updatedAt ?? a.createdAt ?? 0).getTime(),
        )
        .slice(0, DASHBOARD_ROW_LIMIT),
    [workspaceTasks],
  );

  return (
    <WorkspaceSurface
      aria-busy={isLoading}
      title={translate('recentTasks.title')}
      density="compact"
      className="h-full"
      data-testid="dashboard-recent-tasks"
      flush
      actions={
        <Button asChild variant={ButtonVariant.LINK} size={ButtonSize.INLINE}>
          <Link href={href(APP_ROUTES.WORKSPACE.INBOX)}>
            {translate('recentViewAll')}
          </Link>
        </Button>
      }
    >
      {isLoading && sortedTasks.length === 0 ? (
        <WorkspaceTaskRowsSkeleton rows={4} />
      ) : sortedTasks.length > 0 ? (
        <div>
          {sortedTasks.map((task) => (
            <ListRow
              density="compact"
              key={task.id}
              leading={
                <Badge status={task.status}>
                  {task.status.replaceAll('_', ' ')}
                </Badge>
              }
              meta={task.status.replaceAll('_', ' ')}
              title={task.title}
              trailing={
                <span className="text-2xs text-muted-foreground">
                  {formatRunTime(
                    task.updatedAt ?? task.createdAt,
                    translateTime,
                  )}
                </span>
              }
            />
          ))}
        </div>
      ) : (
        <EmptyState title={translate('recentTasks.empty')} />
      )}
    </WorkspaceSurface>
  );
}

const FIRST_RUN_STEPS = [
  'Describe what you want in the conversation below — a post, a campaign, a research pass.',
  'The agent plans it, runs it, and drops the output in your inbox for review.',
  'Approved work shows up here as runs, tasks, and trends.',
];

function WorkspaceDashboardFirstRun({ trendsHref }: { trendsHref: string }) {
  return (
    <section
      className="gen-shell-empty-state mx-auto w-full max-w-2xl p-8"
      data-testid="workspace-dashboard-first-run"
    >
      <h2 className="text-sm font-medium text-foreground">
        Nothing running yet
      </h2>
      <ol className="mt-4 space-y-2.5">
        {FIRST_RUN_STEPS.map((step, index) => (
          <li
            key={step}
            className="flex gap-3 text-xs leading-5 text-muted-foreground"
          >
            <span className="mt-px inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-border text-2xs font-medium text-foreground/60">
              {index + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
      <div className="mt-6">
        <Button asChild variant={ButtonVariant.SECONDARY} size={ButtonSize.XS}>
          <Link href={trendsHref}>Browse trends for an idea</Link>
        </Button>
      </div>
    </section>
  );
}

/**
 * True once the brand has anything at all to show. Exported because the overview
 * page has to hide its task queue and sidebar on exactly the same condition —
 * two definitions would let the first-run block render with empty bands stacked
 * underneath it, which is the state it exists to replace.
 */
export function hasWorkspaceOverviewSignal({
  activeExecutions,
  executions,
  isExecutionsLoading = false,
  isTasksLoading = false,
  isTrendsLoading = false,
  reviewInbox,
  trendItems = [],
  workspaceTasks,
}: Pick<
  DashboardProps,
  | 'activeExecutions'
  | 'executions'
  | 'isExecutionsLoading'
  | 'isTasksLoading'
  | 'isTrendsLoading'
  | 'reviewInbox'
  | 'trendItems'
  | 'workspaceTasks'
>): boolean {
  // Loading counts as signal: collapsing to the guided block mid-fetch would
  // flash the first-run copy at every returning operator.
  if (isExecutionsLoading || isTasksLoading || isTrendsLoading) {
    return true;
  }

  return (
    activeExecutions.length > 0 ||
    executions.length > 0 ||
    workspaceTasks.length > 0 ||
    reviewInbox.pendingCount > 0 ||
    reviewInbox.recentItems.length > 0 ||
    trendItems.length > 0
  );
}

export function WorkspaceDashboard({
  activeExecutions,
  executions,
  isExecutionsLoading = false,
  isTasksLoading = false,
  isTrendsLoading = false,
  reviewInbox,
  stats,
  trendsHref: providedTrendsHref,
  trendItems = [],
  workspaceTasks,
}: DashboardProps) {
  const { href } = useOrgUrl();
  const scopedTrendsHref =
    providedTrendsHref ?? href(APP_ROUTES.DISCOVERY.FEED);
  // A brand with nothing in it used to render six empty bands stacked on top of
  // each other. Collapse the whole thing into one guided block instead.
  if (
    !hasWorkspaceOverviewSignal({
      activeExecutions,
      executions,
      isExecutionsLoading,
      isTasksLoading,
      isTrendsLoading,
      reviewInbox,
      trendItems,
      workspaceTasks,
    })
  ) {
    return <WorkspaceDashboardFirstRun trendsHref={scopedTrendsHref} />;
  }

  // Overview lives inside the conversation canvas, so it stays a centered,
  // hard-capped 3/6/9 card grid. The dense back-office chart grid now lives in
  // the operations module (`automation/runs/RunChartsGrid`), not here.
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <DashboardStatsStrip
        activeExecutions={activeExecutions}
        isExecutionsLoading={isExecutionsLoading}
        isTasksLoading={isTasksLoading}
        reviewInbox={reviewInbox}
        stats={stats}
        workspaceTasks={workspaceTasks}
      />

      <DashboardAgentCards
        activeExecutions={activeExecutions}
        executions={executions}
        isLoading={isExecutionsLoading}
      />

      <CollectionGrid data-testid="dashboard-panels" maxColumns={3}>
        <DashboardRecentActivity
          isLoading={isTasksLoading}
          workspaceTasks={workspaceTasks}
        />
        <DashboardRecentTasks
          isLoading={isTasksLoading}
          workspaceTasks={workspaceTasks}
        />
        <OverviewTrendsPanel
          trends={trendItems}
          isLoading={isTrendsLoading}
          viewAllHref={scopedTrendsHref}
        />
      </CollectionGrid>
    </div>
  );
}
