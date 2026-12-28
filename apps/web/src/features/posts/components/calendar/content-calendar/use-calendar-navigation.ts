import type {
  CalendarOptions,
  Calendar as FullCalendarInstance,
} from 'fullcalendar';
import { type RefObject, useCallback, useRef } from 'react';
import type { FullCalendarHostProps } from './content-calendar-view.helpers';

export interface NavigableCalendarProps extends FullCalendarHostProps {
  /** Where a new instance opens. Read when it is built, not with the options. */
  getStart: () => Pick<CalendarOptions, 'initialDate' | 'initialView'>;
  onReady: (calendar: FullCalendarInstance) => void;
}

type CalendarMove = (calendar: FullCalendarInstance) => void;

/**
 * The toolbar's hold on the calendar instance. The grid is gone while a period
 * loads, but the toolbar stays usable, so a click then waits for the next
 * instance instead of being dropped.
 */
export function useCalendarNavigation(
  calendarRef: RefObject<FullCalendarInstance | null>,
) {
  const pendingMovesRef = useRef<CalendarMove[]>([]);

  const navigate = useCallback(
    (move: CalendarMove) => {
      if (calendarRef.current) {
        move(calendarRef.current);
      } else {
        pendingMovesRef.current.push(move);
      }
    },
    [calendarRef],
  );

  const applyPendingMoves = useCallback((calendar: FullCalendarInstance) => {
    for (const move of pendingMovesRef.current.splice(0)) {
      move(calendar);
    }
  }, []);

  return { applyPendingMoves, navigate };
}
