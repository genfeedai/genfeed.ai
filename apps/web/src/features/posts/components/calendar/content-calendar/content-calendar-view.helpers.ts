import type ConnectedAccountStack from '@ui/display/connected-account/ConnectedAccountStack';
import type {
  CalendarOptions,
  Calendar as FullCalendarInstance,
} from 'fullcalendar';
import classicThemePlugin from 'fullcalendar/themes/classic';
import type { ComponentProps, CSSProperties, RefObject } from 'react';
import type {
  CalendarEventAction,
  CalendarViewKey,
} from '@/props/components/calendar.props';

// `fullcalendar/all` already carries the interaction, day grid, time grid and
// list plugins; the classic theme is the one it leaves out. Do not import the
// `Calendar` class from the bare `fullcalendar` entry: in the production build
// it resolved to undefined, so `new Calendar()` threw "is not a constructor"
// and the calendar showed "failed to load".
export const FULLCALENDAR_PLUGINS = [classicThemePlugin];

export interface AccountPortalEntry {
  accounts: ComponentProps<typeof ConnectedAccountStack>['items'];
  container: HTMLElement;
  isChip: boolean;
  key: string;
}

export interface ActionPortalEntry {
  actions: CalendarEventAction[];
  container: HTMLElement;
  key: string;
}

export interface FullCalendarHostProps {
  options: CalendarOptions;
  calendarRef: RefObject<FullCalendarInstance | null>;
  onDestroy?: () => void;
}

export interface CalendarDateRange {
  end: Date;
  start: Date;
}

export const calendarThemeStyle = {
  '--fc-classic-background': 'hsl(var(--background))',
  '--fc-classic-foreground': 'hsl(var(--foreground))',
  '--fc-classic-faint': 'hsl(var(--muted))',
  '--fc-classic-muted': 'hsl(var(--muted))',
  '--fc-classic-strong': 'hsl(var(--accent))',
  '--fc-classic-muted-foreground': 'hsl(var(--muted-foreground))',
  '--fc-classic-faint-foreground': 'hsl(var(--muted-foreground))',
  '--fc-classic-today': 'hsl(var(--primary) / 0.05)',
  '--fc-classic-highlight': 'hsl(var(--primary) / 0.1)',
  '--fc-classic-now': 'hsl(var(--destructive))',
  '--fc-classic-border': 'hsl(var(--border))',
  '--fc-classic-strong-border': 'hsl(var(--border-strong))',
} as CSSProperties;

/**
 * Product view names -> FullCalendar view ids. Hosts pick layouts by intent
 * (`month`) and never name the plugin-specific view (`dayGridMonth`).
 */
const VIEW_IDS: Record<CalendarViewKey, string> = {
  day: 'timeGridDay',
  list: 'listWeek',
  month: 'dayGridMonth',
  week: 'timeGridWeek',
};

const VIEW_KEYS: Record<string, CalendarViewKey> = {
  dayGridMonth: 'month',
  listWeek: 'list',
  timeGridDay: 'day',
  timeGridWeek: 'week',
};

export const DEFAULT_VIEWS: CalendarViewKey[] = [
  'day',
  'week',
  'month',
  'list',
];
export const DAY_VIEW_ID = VIEW_IDS.day;

/**
 * Marks which event the side panel belongs to. The calendar instance is rebuilt
 * whenever its options change, so the selection is written onto the DOM instead
 * of into the options, and a selection change never rebuilds the grid.
 */
export function markSelectedEvent(
  el: HTMLElement,
  selectedItemId: string | null,
) {
  const isSelected =
    selectedItemId !== null && el.dataset.eventId === selectedItemId;
  if (isSelected) {
    el.setAttribute('data-selected', 'true');
    el.setAttribute('aria-current', 'true');
  } else {
    el.removeAttribute('data-selected');
    el.removeAttribute('aria-current');
  }
}

export function toViewId(view: CalendarViewKey): string {
  return VIEW_IDS[view];
}

export function fromViewId(viewId: string): CalendarViewKey | null {
  return VIEW_KEYS[viewId] ?? null;
}
