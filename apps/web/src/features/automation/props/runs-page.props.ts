import type { ReactNode } from 'react';
import type { RunCalendarView } from '@/features/automation/props/run-calendar.props';

/** The list of runs, the list of schedules, and the calendar's three layouts. */
export type RunsPageView = RunCalendarView | 'runs' | 'schedules';

export interface PlannedRunsProps {
  /** Only schedules whose name contains this. */
  query: string;
}

export interface RunsViewProps {
  /** The page's view choice and New button, the same in every view. */
  controls: ReactNode;
}

export interface SchedulesViewProps extends RunsViewProps {
  onNewConversation: () => void;
}

export interface RunsCalendarProps extends RunsViewProps {
  /** `YYYY-MM-DD` the calendar opens on; today when absent. */
  date?: string;
  onOpenDay: (date: string) => void;
  view: RunCalendarView;
}
