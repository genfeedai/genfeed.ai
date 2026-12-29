import type { IClockTime } from '@genfeedai/contracts/interfaces';
import type { ConnectedAccountData } from '@genfeedai/props/ui/display/connected-account.props';
import type { ReactNode } from 'react';

export interface CalendarItem {
  id: string;
  title: string;
  scheduledDate?: string | Date;
  status: string;
  /** Dimmed and inert: no preview, click, open or drag. */
  isDisabled?: boolean;
  /** Shown and openable like any event, but cannot be dragged to another time. */
  isLocked?: boolean;
}

/**
 * The calendar layouts a host can offer. Deliberately product-level names rather
 * than FullCalendar view ids, so a host never has to know which plugin backs a
 * view.
 */
export type CalendarViewKey = 'day' | 'week' | 'month' | 'list';

/**
 * The calendar's own chrome: the period navigation (prev, next, range, Today)
 * and the view dropdown. A host with a sub bar mounts both there.
 */
export interface CalendarToolbar {
  navigation: ReactNode;
  viewMenu: ReactNode;
}

/**
 * Visual weight of an event badge. Tones map to classes in
 * `packages/styles/calendar.css` rather than utility classes: the badge DOM is
 * constructed at runtime inside FullCalendar's `eventContent`, and Tailwind
 * cannot see class names that only exist at runtime.
 */
export type CalendarEventBadgeTone =
  | 'cancelled'
  | 'danger'
  | 'info'
  | 'muted'
  | 'success'
  | 'warning';

export interface CalendarEventBadge {
  label: string;
  tone: CalendarEventBadgeTone;
}

/**
 * One publish destination rendered on an event as a platform icon. `id` is the
 * canonical lowercase platform id keying the shared platform-icon lookup;
 * `label` is the human name carried into the icon group's tooltip/aria-label.
 */
/** One account an event posts to, with the data the shared avatar draws. */
export interface CalendarEventAccount extends ConnectedAccountData {
  id: string;
}

export interface CalendarEventChannel {
  id: string;
  label: string;
}

/**
 * Compact metadata rendered inside a dense calendar event. `shortLabel` is the
 * visible week-grid token (for example `IG`); `label` remains the full,
 * accessible channel name.
 */
export interface CalendarEventIndicator {
  label: string;
  shortLabel: string;
}

/**
 * A drag-reschedule the host has not committed yet. `revert` restores the event
 * to its previous slot and must be called when the mutation fails, so the
 * calendar never keeps an optimistic position the backend rejected.
 */
export interface CalendarEventDrop<T extends CalendarItem> {
  item: T;
  revert: () => void;
  start: Date;
}

/**
 * A real control rendered on a focused calendar event. Hosts supply React
 * actions so missing-slot Generate is a keyboard-reachable Button, not a
 * hover-only overlay.
 */
export interface CalendarEventAction {
  id: string;
  label: string;
  onClick: () => void;
}

export interface ContentCalendarProps<T extends CalendarItem> {
  items: T[];
  title?: string;
  description?: string;
  onEventClick: (item: T) => void;
  /**
   * Goes straight to the item's own page (the post detail). Offered as an arrow
   * on the slot and on double-click, for the items `canOpenEvent` accepts.
   */
  onEventOpen?: (item: T) => void;
  /** Which items have a page `onEventOpen` can go to. */
  canOpenEvent?: (item: T) => boolean;
  /**
   * What the operator sees while hovering a slot: the media and caption that
   * will go live. Return `null` for items with nothing to preview. Rendered by
   * the host so the calendar stays free of data fetching.
   */
  renderEventPreview?: (item: T) => ReactNode;
  /**
   * Called when pointer or keyboard focus reaches an event, before it is
   * clicked, so the caller can prepare the page the click will open.
   */
  onEventIntent?: (item: T) => void;
  onDatesChange: (start: Date, end: Date) => void;
  getEventColor: (item: T) => string;
  /**
   * Status badge rendered inside the event cell. Return `null` to keep
   * FullCalendar's default rendering for that event.
   */
  getEventBadge?: (item: T) => CalendarEventBadge | null;
  /**
   * Channels the event publishes to, rendered as platform icons ahead of the
   * title so a dense week grid still shows where each release goes. Return an
   * empty list to render that event without icons.
   */
  getEventChannels?: (item: T) => CalendarEventChannel[];
  /**
   * The accounts an event goes to, drawn as profile pictures with their
   * platform badge at the start of the event. Empty or absent draws none.
   */
  getEventAccounts?: (item: T) => CalendarEventAccount[];
  /**
   * Channel or destination metadata rendered before the status badge. The
   * calendar keeps one token visible and summarizes the remainder so release
   * groups stay readable in narrow week columns.
   */
  getEventIndicators?: (item: T) => CalendarEventIndicator[];
  /**
   * Per-item drag eligibility. Dragging stays off unless a host supplies both
   * this and `onEventDrop`.
   */
  isItemDraggable?: (item: T) => boolean;
  /**
   * Called once a drag lands, before the host has persisted anything.
   */
  onEventDrop?: (change: CalendarEventDrop<T>) => void;
  /**
   * Empty-cell click. Used to book a one-off missing slot at that instant.
   */
  onDateClick?: (start: Date) => void;
  /**
   * Preferred posting times for the visible credentials. Day view rows are
   * these times plus any instant that already has a post. Slots are a
   * convenience, not a lock — week/month still accept times outside the list.
   */
  preferredTimes?: IClockTime[];
  /**
   * The item the host's side panel is showing. Its event is highlighted and the
   * rest are dimmed so the selection is visible at a glance. Controlled by the
   * host; changing it never rebuilds the grid.
   */
  selectedItemId?: string | null;
  /**
   * Brand IANA timezone used to label day-view rows and map occupied instants.
   * Falls back to UTC when omitted.
   */
  timezone?: string;
  /**
   * Fired when the operator switches day/week/month/list, including the first
   * datesSet. Month aggregation lives in the host because only the host knows
   * which items are ghosts.
   */
  onViewChange?: (view: CalendarViewKey) => void;
  /**
   * Actions mounted onto a focused event as real buttons. Missing slots use
   * this for Generate so the control is keyboard-reachable.
   */
  getEventActions?: (item: T) => CalendarEventAction[];
  /**
   * Layout shown on first render. Subsequent view switches are owned by the
   * calendar, so this is genuinely initial rather than a controlled value.
   */
  initialView?: CalendarViewKey;
  /**
   * Layout chosen by the host, which then owns the view switcher. The calendar
   * keeps the visible date when this changes.
   */
  view?: CalendarViewKey;
  /** Day the calendar opens on, as a date or `YYYY-MM-DD`. Defaults to today. */
  initialDate?: Date | string;
  /**
   * Layouts offered in the header toolbar, in display order. A single-entry list
   * hides the switcher entirely.
   */
  views?: CalendarViewKey[];
  embedded?: boolean;
  /**
   * Hands the calendar's navigation and view dropdown to the host's sub bar.
   * The calendar renders no toolbar of its own: page controls never sit in
   * the content.
   */
  onToolbarChange: (toolbar: CalendarToolbar) => void;
  modal?: ReactNode;
  /**
   * While the host is still fetching the visible window, keep FullCalendar
   * unmounted. A first-paint construct/render throw inside the host would
   * otherwise loop the protected-shell ErrorBoundary on Try Again.
   */
  isLoading?: boolean;
  /**
   * Rendered in place of the (otherwise blank) time grid when there are no
   * schedulable events. Lets the host surface a meaningful empty state instead
   * of a full 48-row grid that reads as broken rather than "no events".
   */
  emptyState?: ReactNode;
}
