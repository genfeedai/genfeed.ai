import { cn } from '@genfeedai/helpers';
import type { ElementType, HTMLAttributes, ReactNode, Ref } from 'react';

type GridFrameElement = 'article' | 'div' | 'section';
type GridFrameRowElement = 'div' | 'ol' | 'ul';
type GridFrameCellElement = 'article' | 'div' | 'li' | 'section';

export type GridFrameColumns = 1 | 2 | 3 | 4;
export type GridFrameCellPadding = 'lg' | 'md' | 'none' | 'sm';

const CROSSHAIR_POSITION_CLASSES = [
  '-left-[5px] -top-[5px]',
  '-right-[5px] -top-[5px]',
  '-bottom-[5px] -left-[5px]',
  '-bottom-[5px] -right-[5px]',
] as const;

const COLUMN_CLASSES: Record<GridFrameColumns, string> = {
  1: '',
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-2 lg:grid-cols-3',
  4: 'sm:grid-cols-2 lg:grid-cols-4',
};

const CELL_PADDING_CLASSES: Record<GridFrameCellPadding, string> = {
  lg: 'p-8',
  md: 'p-6',
  none: 'p-0',
  sm: 'p-4',
};

export interface GridFrameProps extends HTMLAttributes<HTMLElement> {
  as?: GridFrameElement;
  children?: ReactNode;
  ref?: Ref<HTMLElement>;
  /** Draws a 9px `+` mark on each outer corner from the `sm` breakpoint up. */
  showCrosshairs?: boolean;
}

/**
 * A bordered plane split into rows and cells by 1px rules. Cells are flat
 * planes: never nest a `Card` inside one.
 */
function GridFrame({
  as = 'div',
  children,
  className,
  ref,
  showCrosshairs = true,
  ...props
}: GridFrameProps) {
  // Widened so one `HTMLElement` ref fits every allowed tag.
  const Component = as as ElementType;

  return (
    <Component
      className={cn('relative border border-border bg-background', className)}
      ref={ref}
      {...props}
    >
      {children}
      {showCrosshairs
        ? CROSSHAIR_POSITION_CLASSES.map((positionClassName) => (
            <svg
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute hidden text-border-strong sm:block',
                positionClassName,
              )}
              data-slot="grid-frame-crosshair"
              fill="none"
              focusable="false"
              height={9}
              key={positionClassName}
              stroke="currentColor"
              strokeWidth={1}
              viewBox="0 0 9 9"
              width={9}
            >
              <path d="M4.5 0v9M0 4.5h9" />
            </svg>
          ))
        : null}
    </Component>
  );
}

GridFrame.displayName = 'GridFrame';

export interface GridFrameRowProps extends HTMLAttributes<HTMLElement> {
  as?: GridFrameRowElement;
  children?: ReactNode;
  /** Columns at the widest breakpoint; rows stack to one column on phones. */
  columns?: GridFrameColumns;
  ref?: Ref<HTMLDivElement>;
}

/**
 * One band of the frame. Each cell draws its own right and bottom rule; the
 * grid overhangs the row by 1px, so the outer frame border clips the trailing
 * rules and every divider stays a single pixel at every column count.
 */
function GridFrameRow({
  as: Component = 'div',
  children,
  className,
  columns = 1,
  ref,
  ...props
}: GridFrameRowProps) {
  return (
    <div
      className="overflow-hidden border-t border-border first:border-t-0"
      data-slot="grid-frame-row"
      ref={ref}
    >
      <Component
        className={cn(
          '-mb-px -mr-px grid grid-cols-1',
          COLUMN_CLASSES[columns],
          className,
        )}
        {...props}
      >
        {children}
      </Component>
    </div>
  );
}

GridFrameRow.displayName = 'GridFrameRow';

export interface GridFrameCellProps extends HTMLAttributes<HTMLElement> {
  as?: GridFrameCellElement;
  children?: ReactNode;
  /** Adds a quiet hover fill for cells that link or open something. */
  isInteractive?: boolean;
  padding?: GridFrameCellPadding;
  ref?: Ref<HTMLElement>;
}

function GridFrameCell({
  as = 'div',
  children,
  className,
  isInteractive = false,
  padding = 'md',
  ref,
  ...props
}: GridFrameCellProps) {
  // Widened so one `HTMLElement` ref fits every allowed tag.
  const Component = as as ElementType;

  return (
    <Component
      className={cn(
        'min-w-0 border-b border-r border-border bg-background',
        CELL_PADDING_CLASSES[padding],
        isInteractive && 'transition-colors duration-150 hover:bg-card',
        className,
      )}
      data-slot="grid-frame-cell"
      ref={ref}
      {...props}
    >
      {children}
    </Component>
  );
}

GridFrameCell.displayName = 'GridFrameCell';

export { GridFrame, GridFrameCell, GridFrameRow };
