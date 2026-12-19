import type { ReactNode } from 'react';
import type { RunCalendarView } from '@/features/automation/props/run-calendar.props';

/** The calendar's three layouts, then the two lists. */
export type RunsPageView = RunCalendarView | 'runs' | 'schedules';

export interface RunsViewProps {
  /** The page's view menu and New button, the same in every view. */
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
