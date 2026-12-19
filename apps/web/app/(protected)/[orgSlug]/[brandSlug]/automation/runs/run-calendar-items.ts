import {
  AgentRunFrequency,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers';
import {
  getAgentRunIntervalMinutes,
  projectCronOccurrences,
  projectIntervalOccurrences,
} from '@genfeedai/helpers/automation/schedule-occurrences.helper';
import type {
  BuildRunCalendarItemsInput,
  RunCalendarItem,
  RunCalendarState,
  RunCalendarView,
} from '@/features/automation/props/run-calendar.props';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import { getPendingApproval } from '@/features/workflows/utils/workflow-run';

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;
const DAY_MS = DAY_MINUTES * MINUTE_MS;

/** A schedule due more often than this in one day shows as one item. */
const MAX_OCCURRENCES_PER_DAY: Record<RunCalendarView, number> = {
  day: 24,
  month: 1,
  week: 4,
};
/** A month day with more items than this shows one count per state. */
const MAX_MONTH_DAY_ITEMS = 4;

const STATE_ORDER: readonly RunCalendarState[] = [
  'waiting',
  'failed',
  'running',
  'completed',
  'cancelled',
  'upcoming',
];

const EXECUTION_STATES: Record<WorkflowExecutionStatus, RunCalendarState> = {
  [WorkflowExecutionStatus.CANCELLED]: 'cancelled',
  [WorkflowExecutionStatus.COMPLETED]: 'completed',
  [WorkflowExecutionStatus.FAILED]: 'failed',
  [WorkflowExecutionStatus.PENDING]: 'running',
  [WorkflowExecutionStatus.RUNNING]: 'running',
};

function createDayClock(timeZone: string) {
  const dayFormat = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone,
    year: 'numeric',
  });
  const timeFormat = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    timeZone,
  });
  const minutesOfDay = (date: Date): number => {
    const [hours = 0, minutes = 0] = timeFormat
      .format(date)
      .split(':')
      .map(Number);
    return hours * 60 + minutes;
  };

  return {
    /** `YYYY-MM-DD` in the calendar's timezone. */
    dayKey: (date: Date): string => dayFormat.format(date),
    /** The next local midnight, on 23 and 25 hour days too. */
    nextMidnight: (date: Date): Date => {
      const wholeMinute = Math.floor(date.getTime() / MINUTE_MS) * MINUTE_MS;
      const midnight =
        wholeMinute - minutesOfDay(new Date(wholeMinute)) * MINUTE_MS;
      const guess = new Date(midnight + DAY_MS);
      const drift = minutesOfDay(guess);
      const correction = drift > DAY_MINUTES / 2 ? DAY_MINUTES - drift : -drift;
      const next = new Date(guess.getTime() + correction * MINUTE_MS);
      // Where the clock skips midnight, the day starts at the guess itself.
      return next > date ? next : guess;
    },
  };
}

type DayClock = ReturnType<typeof createDayClock>;

function toRunItem(execution: IWorkflowExecution): RunCalendarItem {
  return {
    id: `run:${execution.id}`,
    scheduledDate: execution.createdAt,
    status: getPendingApproval(execution)
      ? 'waiting'
      : EXECUTION_STATES[execution.status],
    target: { kind: 'run', runId: execution.id },
    title: getWorkflowExecutionLabel(execution),
  };
}

function projectOccurrences(
  schedule: ScheduledItem,
  window: { from: Date; limit: number; to: Date },
  now: Date,
): Date[] {
  if (schedule.cadence.kind === 'cron') {
    return projectCronOccurrences(
      schedule.cadence.cron,
      schedule.timezone,
      window,
    );
  }
  if (!schedule.nextRunAt) {
    return [];
  }
  const { frequency } = schedule.cadence;
  const nextRunAt = new Date(schedule.nextRunAt);
  return projectIntervalOccurrences(
    // An overdue agent starts on the scheduler's next pass.
    nextRunAt < now ? now : nextRunAt,
    getAgentRunIntervalMinutes(
      Object.values(AgentRunFrequency).find((value) => value === frequency),
    ),
    window,
  );
}

function buildUpcomingItems(
  schedule: ScheduledItem,
  { labels, now, range, view }: BuildRunCalendarItemsInput,
  clock: DayClock,
): RunCalendarItem[] {
  if (schedule.status === 'paused') {
    return [];
  }
  const maxPerDay = MAX_OCCURRENCES_PER_DAY[view];
  const items: RunCalendarItem[] = [];
  let from = range.from > now ? range.from : now;

  while (from < range.to) {
    const midnight = clock.nextMidnight(from);
    const to = midnight < range.to ? midnight : range.to;
    const occurrences = projectOccurrences(
      schedule,
      { from, limit: maxPerDay + 1, to },
      now,
    );
    const isCollapsed = occurrences.length > maxPerDay;
    const title = isCollapsed
      ? `${schedule.name} · ${labels.cadence(schedule)}`
      : schedule.name;
    for (const date of isCollapsed ? occurrences.slice(0, 1) : occurrences) {
      items.push({
        id: `schedule:${schedule.kind}:${schedule.id}:${date.getTime()}`,
        scheduledDate: date.toISOString(),
        status: 'upcoming',
        target: { kind: 'schedule', schedule },
        title,
      });
    }
    from = to;
  }
  return items;
}

/**
 * A scheduled conversation's runs are not workflow runs the API lists, so
 * only its latest one is known.
 */
function buildConversationRunItems({
  conversations,
  now,
  range,
  schedules,
}: BuildRunCalendarItemsInput): RunCalendarItem[] {
  return schedules.flatMap((schedule) => {
    if (schedule.kind !== 'conversation' || !schedule.lastRunAt) {
      return [];
    }
    const ranAt = new Date(schedule.lastRunAt);
    if (ranAt < range.from || ranAt >= range.to || ranAt > now) {
      return [];
    }
    const conversation = conversations.find(({ id }) => id === schedule.id);
    return [
      {
        id: `conversation:${schedule.id}`,
        scheduledDate: ranAt.toISOString(),
        status: conversation?.lastStatus === 'failed' ? 'failed' : 'completed',
        target: { kind: schedule.threadId ? 'thread' : 'schedule', schedule },
        title: schedule.name,
      },
    ];
  });
}

/** Month view: a crowded day becomes one count per state that opens the day. */
function groupCrowdedDays(
  items: readonly RunCalendarItem[],
  { labels }: BuildRunCalendarItemsInput,
  clock: DayClock,
): RunCalendarItem[] {
  const days = new Map<string, RunCalendarItem[]>();
  for (const item of items) {
    const key = clock.dayKey(new Date(item.scheduledDate));
    days.set(key, [...(days.get(key) ?? []), item]);
  }

  return [...days].flatMap(([date, dayItems]) =>
    dayItems.length <= MAX_MONTH_DAY_ITEMS
      ? dayItems
      : STATE_ORDER.flatMap((status) => {
          const matching = dayItems.filter((item) => item.status === status);
          const [first] = matching;
          return first
            ? [
                {
                  id: `day:${date}:${status}`,
                  scheduledDate: first.scheduledDate,
                  status,
                  target: { date, kind: 'day' as const },
                  title: labels.aggregate(status, matching.length),
                },
              ]
            : [];
        }),
  );
}

/** Past runs on the day they happened, scheduled ones on the day they are due. */
export function buildRunCalendarItems(
  input: BuildRunCalendarItemsInput,
): RunCalendarItem[] {
  const clock = createDayClock(input.timezone);
  const items = [
    ...input.executions.map(toRunItem),
    ...buildConversationRunItems(input),
    ...input.schedules.flatMap((schedule) =>
      buildUpcomingItems(schedule, input, clock),
    ),
  ].sort(
    (left, right) =>
      new Date(left.scheduledDate).getTime() -
      new Date(right.scheduledDate).getTime(),
  );

  if (input.view === 'month') {
    return groupCrowdedDays(items, input, clock);
  }
  // The day view is a plain list of titles, so each one says its state.
  return input.view === 'day'
    ? items.map((item) => ({
        ...item,
        title: `${item.title} · ${input.labels.state(item.status)}`,
      }))
    : items;
}
