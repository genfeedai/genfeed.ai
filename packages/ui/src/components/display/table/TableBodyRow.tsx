'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { PrefetchOnIntentProps } from '@genfeedai/hooks/navigation/use-prefetch-on-intent/use-prefetch-on-intent';
import type {
  TableAction,
  TableColumn,
  TableRowLink,
} from '@genfeedai/props/ui/display/table.props';
import { TableRowActionsCell } from '@ui/display/table/TableRowActionsCell';
import type { CheckboxProps } from '@ui/primitives/checkbox';
import {
  focusRingClassName,
  focusRingInsetClassName,
} from '@ui/primitives/focus-ring';
import Link from 'next/link';
import type {
  ComponentType,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
} from 'react';
import { Fragment } from 'react';

interface TableCellContentProps<T> {
  column: TableColumn<T>;
  item: T;
  /** Turns the primary content into the link to the row's detail page. */
  nameLink?: TableRowLink;
  /** Set on long lists, where a link prepares its page on intent only. */
  getIntentProps?: (href: string) => PrefetchOnIntentProps;
}

function TableCellContent<T>({
  column,
  item,
  nameLink,
  getIntentProps,
}: TableCellContentProps<T>) {
  const rawValue = item[column.key as keyof T];
  const content = column.render
    ? column.render(item)
    : rawValue === null || rawValue === undefined
      ? ''
      : String(rawValue);

  const primary = nameLink ? (
    <Link
      aria-label={nameLink.label}
      className={cn('rounded-sm no-underline', focusRingClassName)}
      href={nameLink.href}
      prefetch={getIntentProps ? false : undefined}
      {...getIntentProps?.(nameLink.href)}
    >
      {content}
    </Link>
  ) : (
    content
  );

  const subtext = column.subtext?.(item);
  const hasSubtext =
    subtext !== null &&
    subtext !== undefined &&
    (typeof subtext !== 'string' || subtext.trim().length > 0);

  if (!hasSubtext) {
    return primary;
  }

  return (
    <div className="min-w-0">
      <div className="min-w-0 truncate text-sm font-medium text-foreground">
        {primary}
      </div>
      <div className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">
        {subtext}
      </div>
    </div>
  );
}

interface TableBodyRowProps<T> {
  actions: TableAction<T>[];
  CheckboxComponent: ComponentType<CheckboxProps>;
  columnCount: number;
  columns: TableColumn<T>[];
  coverLink?: TableRowLink;
  expandedContent?: ReactNode;
  groupHeadingContent?: ReactNode;
  hasRowActions: boolean;
  index: number;
  isActivatable: boolean;
  isCompact: boolean;
  isSelected: boolean;
  isSidebarRow: boolean;
  item: T;
  itemId: string;
  nameLink?: TableRowLink;
  onRowClick: (item: T, event: MouseEvent<HTMLTableRowElement>) => void;
  onRowKeyDown: (item: T, event: KeyboardEvent<HTMLTableRowElement>) => void;
  onSelectItem: (item: T) => void;
  renderRowActions?: (item: T) => ReactNode;
  rowClassName?: string;
  rowIntentProps?: (href: string) => PrefetchOnIntentProps;
  selectable: boolean;
}

export function TableBodyRow<T>({
  actions,
  CheckboxComponent,
  columnCount,
  columns,
  coverLink,
  expandedContent,
  groupHeadingContent,
  hasRowActions,
  index,
  isActivatable,
  isCompact,
  isSelected,
  isSidebarRow,
  item,
  itemId,
  nameLink,
  onRowClick,
  onRowKeyDown,
  onSelectItem,
  renderRowActions,
  rowClassName,
  rowIntentProps,
  selectable,
}: TableBodyRowProps<T>) {
  const isHighlighted = isSelected || isSidebarRow;

  return (
    <Fragment>
      {groupHeadingContent ? (
        <tr>
          <td className="p-0" colSpan={columnCount}>
            {groupHeadingContent}
          </td>
        </tr>
      ) : null}
      <tr
        aria-current={isSidebarRow ? 'true' : undefined}
        aria-selected={selectable ? isSelected : undefined}
        className={cn(
          'group transition-colors duration-200 odd:bg-card/50 hover:bg-accent/60',
          // `odd:bg-card/50` outranks a bare `bg-accent`, so the tint is
          // repeated on odd rows or the first row never shows it.
          isHighlighted && 'bg-accent odd:bg-accent',
          // A linked row positions the overlay anchor below; the click
          // affordance comes from the anchor, not the row.
          coverLink && 'relative cursor-pointer',
          !coverLink &&
            isActivatable &&
            cn('cursor-pointer', focusRingInsetClassName),
          rowClassName,
        )}
        data-state={isHighlighted ? 'selected' : undefined}
        onClick={coverLink ? undefined : (event) => onRowClick(item, event)}
        onKeyDown={
          !coverLink && isActivatable
            ? (event) => onRowKeyDown(item, event)
            : undefined
        }
        tabIndex={!coverLink && isActivatable ? 0 : undefined}
      >
        {selectable && (
          <td
            className={cn(
              // z-10 lifts the checkbox above a row-link anchor, which comes
              // later in the DOM and would otherwise paint over it and turn
              // "select" into "navigate".
              'relative z-10 align-middle',
              isCompact ? 'w-8 p-2' : 'w-12 p-4',
            )}
          >
            <CheckboxComponent
              aria-label={`Select row ${index + 1}`}
              isChecked={isSelected}
              name={`select-${itemId || index}`}
              onChange={() => onSelectItem(item)}
            />
          </td>
        )}
        {columns.map((column, columnIndex) => (
          <td
            key={String(column.key)}
            className={cn(
              'align-middle text-foreground/80',
              isCompact ? 'px-2 py-2' : 'px-4 py-3',
              column.className,
            )}
          >
            {coverLink && columnIndex === 0 ? (
              <>
                {/* The anchor covers the whole row (the `tr` is the positioned
                ancestor), so ordinary cells must stay unpositioned — anything
                painted above it swallows the click, and a linked row has no
                `onClick` fallback. Only the checkbox and action cells are
                raised, and they are positioned on their own `td`. */}
                <Link
                  aria-label={coverLink.label}
                  className={cn('absolute inset-0', focusRingInsetClassName)}
                  href={coverLink.href}
                  prefetch={rowIntentProps ? false : undefined}
                  {...rowIntentProps?.(coverLink.href)}
                />
                <TableCellContent column={column} item={item} />
              </>
            ) : (
              <TableCellContent
                column={column}
                getIntentProps={rowIntentProps}
                item={item}
                nameLink={columnIndex === 0 ? nameLink : undefined}
              />
            )}
          </td>
        ))}

        {hasRowActions && (
          <TableRowActionsCell
            actions={actions}
            item={item}
            renderRowActions={renderRowActions}
          />
        )}
      </tr>
      {expandedContent === undefined ? null : (
        <tr className="bg-card/50">
          <td className="px-4 pb-4 align-top" colSpan={columnCount}>
            {expandedContent}
          </td>
        </tr>
      )}
    </Fragment>
  );
}
