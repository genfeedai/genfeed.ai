'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { getBrowserTimezone } from '@helpers/formatting/timezone/timezone.helper';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { usePrefetchOnIntent } from '@hooks/navigation/use-prefetch-on-intent/use-prefetch-on-intent';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import Container from '@ui/layout/container/Container';
import { InlineMessage } from '@ui/primitives/inline-message';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { ScheduleEditDialogs } from '@/features/automation/components/ScheduleEditDialogs';
import type {
  RunCalendarItem,
  RunCalendarState,
} from '@/features/automation/props/run-calendar.props';
import type { RunsCalendarProps } from '@/features/automation/props/runs-page.props';
import type { ScheduleEditTarget } from '@/features/automation/props/schedule-edit-dialogs.props';
import ContentCalendar from '@/features/posts/components/calendar/content-calendar/ContentCalendar';
import { useWorkflowExecutionRange } from '@/hooks/data/workflow-executions/use-workflow-execution-range';
import { useCalendarWeekRange } from '@/hooks/utils/use-calendar-week-range/use-calendar-week-range';
import type {
  CalendarEventBadge,
  CalendarEventBadgeTone,
  CalendarToolbar,
} from '@/props/components/calendar.props';
import {
  describeScheduledCadence,
  useScheduledItemHref,
} from '../scheduled/scheduled-presentation';
import { useScheduledItems } from '../scheduled/use-scheduled-items';
import { buildRunCalendarItems } from './run-calendar-items';

const STATE_COLORS: Record<RunCalendarState, string> = {
  cancelled: '#64748b',
  completed: '#10b981',
  failed: '#ef4444',
  running: '#0ea5e9',
  upcoming: '#8b5cf6',
  waiting: '#f59e0b',
};

/** A completed run is the normal outcome and needs no badge. */
const STATE_BADGE_TONES: Partial<
  Record<RunCalendarState, CalendarEventBadgeTone>
> = {
  cancelled: 'cancelled',
  failed: 'danger',
  running: 'info',
  upcoming: 'muted',
  waiting: 'warning',
};

const getEventColor = (item: RunCalendarItem) => STATE_COLORS[item.status];

/** Past runs on the day they happened and upcoming ones on the day they're due. */
export default function RunsCalendar({
  controls,
  date,
  onOpenDay,
  view,
}: RunsCalendarProps) {
  const translate = useTranslations('common.automation.runsPage');
  const translateRuns = useTranslations('common.automation.workflowExecutions');
  const translateScheduled = useTranslations('common.automation.scheduled');
  const collectionScope = useCollectionScope();
  const isReady = isCollectionFetchReady(collectionScope);
  const { brandId } = toBrandListParams(collectionScope);
  const { selectedBrand } = useBrand();
  const { push } = useRouter();
  const { href } = useOrgUrl();
  const getIntentProps = usePrefetchOnIntent();
  const getScheduleHref = useScheduledItemHref();
  const [range, setRange] = useCalendarWeekRange();
  const [navigation, setNavigation] =
    useState<CalendarToolbar['navigation']>(null);
  const [editing, setEditing] = useState<ScheduleEditTarget | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const from = range?.start ?? new Date(0);
  const to = range?.end ?? from;
  const runs = useWorkflowExecutionRange(
    { brandId, from, to },
    { enabled: isReady && range !== null },
  );
  const scheduled = useScheduledItems({ brandId, isReady });
  const pausedCount = scheduled.items.filter(
    (item) => item.status === 'paused',
  ).length;

  // The brand's schedule zone when it has one, like the Publishing calendar.
  const timezone =
    selectedBrand?.agentConfig?.schedule?.timezone?.trim() ||
    getBrowserTimezone();

  const items = useMemo(
    () =>
      range
        ? buildRunCalendarItems({
            conversations: scheduled.conversations,
            executions: runs.executions,
            labels: {
              aggregate: (state, count) =>
                translate(`counts.${state}`, { count }),
              cadence: (schedule) =>
                describeScheduledCadence(schedule, translateScheduled),
              state: (state) => translate(`states.${state}`),
            },
            now: new Date(),
            range: { from: range.start, to: range.end },
            schedules: scheduled.items,
            timezone,
            view,
          })
        : [],
    [
      range,
      runs.executions,
      scheduled.conversations,
      scheduled.items,
      timezone,
      translate,
      translateScheduled,
      view,
    ],
  );

  const handleDatesChange = useCallback(
    (start: Date, end: Date) => setRange({ end, start }),
    [setRange],
  );
  const handleToolbarChange = useCallback(
    (toolbar: CalendarToolbar) => setNavigation(toolbar.navigation),
    [],
  );

  const getEventBadge = useCallback(
    (item: RunCalendarItem): CalendarEventBadge | null => {
      const tone = STATE_BADGE_TONES[item.status];
      // A day's count already names its state.
      return tone && item.target.kind !== 'day'
        ? { label: translate(`states.${item.status}`), tone }
        : null;
    },
    [translate],
  );

  const getTargetHref = ({ target }: RunCalendarItem): string | undefined => {
    if (target.kind === 'run') {
      return href(`${APP_ROUTES.AUTOMATION.RUNS}/${target.runId}`);
    }
    if (
      target.kind === 'thread' ||
      (target.kind === 'schedule' && target.schedule.kind === 'agent')
    ) {
      return getScheduleHref(target.schedule);
    }
    return undefined;
  };

  const handleEventClick = (item: RunCalendarItem) => {
    const { target } = item;
    if (target.kind === 'day') {
      onOpenDay(target.date);
      return;
    }
    const targetHref = getTargetHref(item);
    if (targetHref) {
      push(targetHref);
      return;
    }
    if (target.kind === 'schedule' && target.schedule.kind !== 'agent') {
      setEditing({ id: target.schedule.id, kind: target.schedule.kind });
    }
  };

  const handleEventIntent = (item: RunCalendarItem) => {
    const targetHref = getTargetHref(item);
    if (targetHref) getIntentProps(targetHref).onPointerEnter();
  };

  const refresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([runs.refresh(), scheduled.refresh()]);
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <Container
      label={translate('title')}
      leading={navigation}
      refresh={
        <ButtonRefresh
          isRefreshing={isRefreshing}
          onClick={() => void refresh()}
        />
      }
      right={controls}
      titleVisibility="sr-only"
    >
      <div className="flex flex-col gap-4">
        {runs.isError ? (
          <ErrorFallback
            compact
            resetErrorBoundary={() => void refresh()}
            title={translateRuns('loadFailed')}
          />
        ) : null}
        {runs.isTruncated ? (
          <InlineMessage tone="warning">
            {translate('notices.truncated')}
          </InlineMessage>
        ) : null}
        {scheduled.error || scheduled.hasPartialError ? (
          <InlineMessage tone="warning">
            {translate('notices.schedulesFailed')}
          </InlineMessage>
        ) : null}
        {pausedCount > 0 ? (
          <InlineMessage>
            {translate('notices.paused', { count: pausedCount })}{' '}
            <Link
              className="underline underline-offset-4"
              href={href(
                `${APP_ROUTES.AUTOMATION.RUNS}?view=schedules&status=paused`,
              )}
            >
              {translate('notices.showPaused')}
            </Link>
          </InlineMessage>
        ) : null}

        <ContentCalendar
          embedded
          getEventBadge={getEventBadge}
          getEventColor={getEventColor}
          initialDate={date}
          // First load only: hiding the calendar on a range change would undo
          // the navigation that asked for it.
          isLoading={runs.isLoading || scheduled.isLoading}
          items={items}
          onDatesChange={handleDatesChange}
          onEventClick={handleEventClick}
          onEventIntent={handleEventIntent}
          onToolbarChange={handleToolbarChange}
          timezone={timezone}
          view={view}
        />
      </div>

      <ScheduleEditDialogs
        brandId={brandId}
        conversations={scheduled.conversations}
        editing={editing}
        onClose={() => setEditing(null)}
        onSaved={() => void scheduled.refresh()}
      />
    </Container>
  );
}
