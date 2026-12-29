import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import type { ReactNode } from 'react';

/** Where a thread stands; the row shows it as an icon and a name. */
export type ThreadListStatus =
  | 'attention'
  | 'done'
  | 'failed'
  | 'idle'
  | 'resolved'
  | 'running';

/** Recency buckets a flat thread list groups its rows into. */
export type ThreadRecencyGroup = 'earlier' | 'last7Days' | 'today';

export interface ThreadListSectionProps {
  children: ReactNode;
  /**
   * The row of the open thread when it is in this section: it stays in sight
   * while the section is folded.
   */
  currentRow?: ReactNode;
  /** More items exist than are loaded: the count reads "50+". */
  hasMore?: boolean;
  /** Puts the count and the chevron at the right edge, as on a full-width row. */
  hasTrailingCount?: boolean;
  /** Starts folded, for sections the operator rarely needs (done, resolved). */
  isDefaultCollapsed?: boolean;
  itemCount: number;
  /** Adds a select-all to the header while a selection is under way. */
  selection?: {
    isAllSelected: boolean;
    isSomeSelected: boolean;
    /** Spoken name of the checkbox, e.g. "Select all in Working". */
    label: string;
    onToggle: () => void;
  };
  title: string;
  'data-testid'?: string;
}

interface ThreadListRowBaseProps {
  /** Accessible name of the row's ⋯ menu trigger. */
  actionsLabel?: string;
  /** Everything the ⋯ menu offers; the menu is left out when empty. */
  actions?: CollectionOverflowAction[];
  /** Spoken name of the row, in place of everything written in it. */
  ariaLabel?: string;
  /** With `lg`: a count at the end of the subtitle's line, e.g. unread. */
  badge?: ReactNode;
  /** The thread open on the page now. */
  isCurrent?: boolean;
  /**
   * The thread's picture: a thumbnail or an avatar, 24px with `sm`, 32px, or 56px with
   * `pictureSize="lg"`. The status then moves from an icon in front of the title
   * to a named one under it.
   */
  leading?: ReactNode;
  /** With `lg`: a mark in front of the title, e.g. an unread dot. */
  marker?: ReactNode;
  /** With `lg`: small facts on a line of their own, under the subtitle. */
  meta?: ReactNode;
  /**
   * Hover or keyboard focus rests on the row (`true`) or left it (`false`), so
   * the page can load the thread before it opens.
   */
  onIntentChange?: (hasIntent: boolean) => void;
  /**
   * `sm` fits one line, ending with the time or, without one, the status.
   * `lg` leads with the picture, up to 56px, and the status and the subtitle each get
   * a line of their own.
   */
  pictureSize?: 'sm' | 'md' | 'lg';
  /**
   * Makes the row selectable: a checkbox takes the picture's or the status
   * icon's place on hover or focus. Touch shows it only while something is
   * selected, so offer a Select action in the ⋯ menu to start.
   */
  selection?: {
    isSelected: boolean;
    /** Some row is selected, so every row shows its checkbox, not its status. */
    isSelecting: boolean;
    /** Spoken name of the checkbox, e.g. "Select {title}". */
    label: string;
    /** `isRange` is set by a Shift-click, which selects from the last pick. */
    onToggle: (options: { isRange: boolean }) => void;
  };
  /** `null` leaves the status out, for a row that has none to show. */
  status?: ThreadListStatus | null;
  /**
   * Name of the status, so the state is not colour alone: written under the
   * title beside a picture, spoken for the icon otherwise.
   */
  statusLabel?: string | null;
  subtitle?: ReactNode;
  /** The right-hand date. Swapped for the ⋯ menu on hover or focus. */
  time?: ReactNode;
  title: string;
  'data-testid'?: string;
}

interface ThreadListRowLinkProps extends ThreadListRowBaseProps {
  href: string;
  isDisabled?: undefined;
  /**
   * Opens the thread in place (a side pane) instead of following `href`. A
   * modified click (new tab, new window) still follows the link.
   */
  onSelect?: () => void;
}

/** A thread that only opens in place: the row is a button, not a link. */
interface ThreadListRowButtonProps extends ThreadListRowBaseProps {
  href?: undefined;
  isDisabled?: boolean;
  onSelect: () => void;
}

export type ThreadListRowProps =
  | ThreadListRowLinkProps
  | ThreadListRowButtonProps;

export interface ThreadListRecencySectionsProps<TItem> {
  getDate: (item: TItem) => string | Date | null | undefined;
  getKey: (item: TItem) => string;
  items: readonly TItem[];
  /** `now` is the list's clock; pass it to `formatThreadTime`. */
  renderRow: (item: TItem, now: Date) => ReactNode;
}
