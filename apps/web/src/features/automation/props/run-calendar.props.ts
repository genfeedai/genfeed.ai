import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import type { ScheduledConversation } from '@genfeedai/services/automation/scheduled-conversations.service';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import type {
  CalendarItem,
  CalendarViewKey,
} from '@/props/components/calendar.props';

/** The calendar's views on the Runs page; its lists are the app's own tables. */
export type RunCalendarView = Exclude<CalendarViewKey, 'list'>;

/** A run's state (`waiting` needs an approval), or `upcoming` for one a schedule will start. */
export type RunCalendarState =
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'running'
  | 'upcoming'
  | 'waiting';

/** What a click on a calendar item opens. */
type RunCalendarTarget =
  | { kind: 'day'; date: string }
  | { kind: 'run'; runId: string }
  | { kind: 'schedule'; schedule: ScheduledItem }
  | { kind: 'thread'; schedule: ScheduledItem };

export interface RunCalendarItem extends CalendarItem {
  scheduledDate: string;
  status: RunCalendarState;
  target: RunCalendarTarget;
}

interface RunCalendarLabels {
  /** "12 completed", for a crowded day in month view. */
  aggregate: (state: RunCalendarState, count: number) => string;
  /** "Every 6 hours". */
  cadence: (schedule: ScheduledItem) => string;
  state: (state: RunCalendarState) => string;
}

export interface BuildRunCalendarItemsInput {
  conversations: readonly ScheduledConversation[];
  executions: readonly IWorkflowExecution[];
  labels: RunCalendarLabels;
  now: Date;
  /** From inclusive, to exclusive. */
  range: { from: Date; to: Date };
  schedules: readonly ScheduledItem[];
  timezone: string;
  view: RunCalendarView;
}
