import type { IconComponent } from '@genfeedai/contracts/types/icon';
import type { ContextSidebarSelectionKind } from '@props/ui/context-sidebar.props';
import type { Key, ReactNode } from 'react';

interface TableGroupHeading {
  key: string;
  content: ReactNode;
}

export interface TableColumn<T> {
  key: keyof T | string;
  header: ReactNode;
  render?: (item: T) => ReactNode;
  subtext?: (item: T) => ReactNode;
  className?: string;
  /**
   * Without `onSortChange` every column sorts the loaded rows by header click;
   * set `false` to opt a column out. With `onSortChange` (server-side sorting)
   * only columns marked `true` sort, because the server decides which it can.
   */
  sortable?: boolean;
  /** Accessible name for the sort control when `header` is not plain text. */
  sortLabel?: string;
  /** What rows are ordered by when it is not `item[key]` (computed or rendered cells). */
  sortValue?: (item: T) => TableSortValue;
}

export type TableSortDirection = 'asc' | 'desc';

export type TableSortValue =
  | string
  | number
  | boolean
  | Date
  | null
  | undefined;

/**
 * Destination for a row that navigates.
 *
 * `label` is the anchor's accessible name: the link is a transparent overlay
 * with no text of its own, so without it a screen reader announces an empty
 * link for every row.
 */
export interface TableRowLink {
  href: string;
  label: string;
}

/**
 * Detail a row opens in the shell's right context sidebar. The table owns the
 * selection, highlights the selected row and clears it when the sidebar closes.
 */
export interface TableRowSidebar<T> {
  /** Drives the sidebar chrome; use the kind that best names the entity. */
  kind: ContextSidebarSelectionKind;
  getId: (item: T) => string;
  getTitle: (item: T) => string;
  getSubtitle?: (item: T) => string | undefined;
  /** `render` starts with the record's title, so the sidebar adds none. */
  hasOwnTitle?: boolean;
  /** The record's detail, rendered inside the sidebar. */
  render: (item: T) => ReactNode;
}

/**
 * What an empty table says. The table draws the faded rows from its own
 * column labels; this supplies the words and the one next step.
 */
interface TableEmptyConfig {
  title: string;
  /** One sentence on what the table lists or what to do next. */
  description?: string;
  icon?: IconComponent;
  /** The single CTA, a verb or verb plus noun ("Create Brand"). */
  action?: {
    label: string;
    icon?: IconComponent;
    onClick: () => void;
  };
}

export interface TableErrorState {
  title: string;
  description?: string;
  onRetry?: () => unknown;
}

interface TableBaseProps<T> {
  error?: TableErrorState;
  items: T[];
  isLoading?: boolean;
  columns: TableColumn<T>[];
  actions?: TableAction<T>[];
  /**
   * Row-specific controls (an overflow menu, a stateful button) that an icon
   * `actions` entry cannot express. Rendered in the same overlay as `actions`:
   * hidden until the row is hovered or focused, floating over the row's right
   * end. Never add an "Actions" column — it sits off-screen until you scroll.
   */
  renderRowActions?: (item: T) => ReactNode;
  /** Render the shared table frame. Disable when a parent surface owns it. */
  framed?: boolean;
  /** Compact padding for dense ledgers; regular tables retain their spacing. */
  density?: 'comfortable' | 'compact';
  /** Localized accessible name for the optional horizontal scroll region. */
  scrollAriaLabel?: string;

  getRowKey?: (item: T, index: number) => Key;
  getRowClassName?: (item: T) => string;
  /** Section title inside the table card chrome (matches Card `label`). */
  label?: string;
  /** Accessible name for the `<table>` element when no visible `label` is shown. */
  ariaLabel?: string;
  /** Title when `empty` is not given. Prefer `empty`, which adds the CTA. */
  emptyLabel?: string;
  empty?: TableEmptyConfig;
  /** A fully custom empty body; replaces the faded rows. */
  emptyState?: ReactNode;

  // Selection support
  selectable?: boolean;
  selectedIds?: string[];
  onSelectionChange?: (selectedIds: string[]) => void;
  getItemId?: (item: T) => string;

  /**
   * Detail page of a row. Rows that return a link render a real anchor, so the
   * router prefetches the destination before the click, and middle-click and
   * cmd-click open it in a new tab. Return `undefined` for a row with nowhere
   * to go.
   *
   * With `rowSidebar` the link sits on the name (first column) and a click on
   * the rest of the row opens the sidebar. Without it the whole row is the
   * link.
   */
  getRowLink?: (item: T) => TableRowLink | undefined;

  /**
   * The standard row contract: click a row to open its detail in the right
   * context sidebar, click the name (see `getRowLink`) to open the page. The
   * open row is kept in the URL as `?selected=<id>`, so a refresh, Back or a
   * shared link reopens it.
   */
  rowSidebar?: TableRowSidebar<T>;

  /** Row click for in-place actions that are not a detail view. */
  onRowClick?: (item: T) => void;

  /**
   * Id (see `getItemId`) of the row whose detail the parent shows in the
   * context sidebar. That row keeps the soft selected tint while the sidebar
   * is open. Use with `onRowClick` when the parent owns the sidebar; `rowSidebar`
   * tracks its own selection.
   */
  activeRowId?: string | null;

  /**
   * Detail panel for a row, rendered as a full-width row directly beneath it.
   * Return `undefined` for a row that is not expanded — the extra row is only
   * emitted when this returns content, so a table that never expands is
   * unchanged.
   */
  renderExpandedRow?: (item: T) => ReactNode | undefined;

  // Visually hide column headers (sr-only for accessibility)
  hideHeader?: boolean;
  /** Only part of the result is loaded. Header sorting requires a controlled order. */
  isPaginated?: boolean;

  /**
   * Stick the column header, and any group heading, under the page header
   * while the rows scroll. Left out, a table with more than 10 rows pins on its
   * own, unless its columns need horizontal scroll (the frame must not be its
   * own scrollport, or `position: sticky` never reaches the page header).
   * `true` or `false` forces the choice.
   */
  isHeaderPinned?: boolean;

  /**
   * Full-width row emitted before the first item of a group. Return null for
   * items that continue the previous group. `key` decides where a new row starts.
   */
  getGroupHeading?: (item: T) => TableGroupHeading | null;

  /**
   * Sorting. By default the table sorts the rows it was given when a header is
   * clicked (a third click restores the original order). Lists that page on the
   * server must sort on the server instead: pass `onSortChange` with the active
   * `sortKey` and `sortDirection`, and mark the columns the server can order
   * with `sortable: true`.
   */
  sortKey?: string;
  sortDirection?: TableSortDirection;
  onSortChange?: (key: string, direction: TableSortDirection) => void;
}

/** Drag scrolling requires a localized name for its focusable scroll region. */
export type TableProps<T> = TableBaseProps<T> &
  (
    | { enableDragScroll?: false }
    | ({ enableDragScroll: true } & (
        | { scrollAriaLabel: string }
        | { ariaLabel: string }
        | { label: string }
      ))
  );

interface TableActionBase<T> {
  icon: ReactNode | ((item: T) => ReactNode);
  /** Tooltip text; also the icon-only control's accessible name unless `ariaLabel` is set. */
  tooltip: string | ((item: T) => string);
  /** A longer accessible name for the control when the tooltip is one word. */
  ariaLabel?: string | ((item: T) => string);
  className?: string;
  /** Colours the glyph for a decision: `success` (approve), `destructive` (reject). */
  tone?: TableActionTone;

  getClassName?: (item: T) => string;
  isDisabled?: (item: T) => boolean;
  isVisible?: (item: T) => boolean;
  tooltipPosition?: 'left' | 'right' | 'top' | 'bottom';
}

export type TableActionTone = 'default' | 'success' | 'destructive';

/** Row action that acts in place. */
interface TableButtonAction<T> extends TableActionBase<T> {
  href?: never;
  isExternal?: never;
  onClick?: (item: T) => void;
}

/**
 * Row action that navigates. Renders a real anchor so the destination can be
 * prefetched and opened in a new tab. Return `undefined` from the resolver for
 * a row with nowhere to go — the action is then omitted for that row.
 * `onClick` runs alongside the navigation (for tracking), not instead of it.
 */
interface TableLinkAction<T> extends TableActionBase<T> {
  href: string | ((item: T) => string | undefined);
  /** Off-site destination: opens in a new tab with `noopener noreferrer`. */
  isExternal?: boolean;
  onClick?: (item: T) => void;
}

/** Icon-only row action, revealed on row hover and keyboard focus. */
export type TableAction<T> = TableButtonAction<T> | TableLinkAction<T>;
