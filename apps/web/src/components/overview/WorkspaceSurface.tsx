import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ListRowsSkeletonProps } from '@genfeedai/props/ui/lists/list-row.props';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { ListRowsSkeleton } from '@ui/lists/list-row/ListRowsSkeleton';
import type { HTMLAttributes, ReactElement, ReactNode } from 'react';

type WorkspaceSurfaceDensity = 'compact' | 'comfortable';
export type WorkspaceSurfaceTone =
  | 'attention'
  | 'critical'
  | 'default'
  | 'muted'
  | 'elevated'
  | 'card'
  | 'outlined';

const FRAME_TONE_CLASSES: Record<WorkspaceSurfaceTone, string> = {
  // Work waiting on the user: a coloured frame so it never reads as one more
  // card. The body stays on the card colour; a tinted fill turns muddy in dark.
  attention:
    'rounded-card border border-warning/50 bg-card text-card-foreground shadow-none',
  card: 'rounded-card bg-card text-card-foreground shadow-border',
  // Broken work waiting on the user (failed runs, lost accounts).
  critical:
    'rounded-card border border-destructive/50 bg-card text-card-foreground shadow-none',
  default: 'rounded-card bg-card text-card-foreground shadow-border',
  elevated: 'rounded-card bg-card text-card-foreground shadow-border-strong',
  muted: 'rounded-card bg-card text-card-foreground shadow-border',
  outlined:
    'rounded-card border border-border bg-card text-card-foreground shadow-none',
};

const HEADER_GAP_CLASSES: Record<WorkspaceSurfaceDensity, string> = {
  comfortable: 'mb-4 gap-2',
  compact: 'mb-3 gap-1.5',
};

const CONTENT_GAP_CLASSES: Record<WorkspaceSurfaceDensity, string> = {
  comfortable: 'gap-5 px-5 py-5 sm:px-6 sm:py-6',
  compact: 'gap-3 px-4 py-3 sm:px-5 sm:py-4',
};

export interface WorkspaceSurfaceProps
  extends Omit<HTMLAttributes<HTMLElement>, 'children' | 'title'> {
  actions?: ReactNode;
  /** Controls inside the frame that remain available while the rows load. */
  toolbar?: ReactNode;
  isLoading?: boolean;
  loadingLabel?: string;
  /**
   * Shapes the loading body like a list of `count` rows (1-8) of the given
   * `size` (see `ListRowsSkeleton`) instead of a single card, so a list section
   * holds about the height its rows will have.
   */
  loadingRows?: { count: number; size?: ListRowsSkeletonProps['size'] };
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  density?: WorkspaceSurfaceDensity;
  description?: ReactNode;
  /** Drops the frame around the body. Use when the child brings its own frame (a Table). */
  framed?: boolean;
  /** Removes body padding so rows and tables run border to border inside the frame. */
  flush?: boolean;
  title?: ReactNode;
  tone?: WorkspaceSurfaceTone;
}

/**
 * Section heading outside the frame, body inside it (Vercel dashboard layout).
 * The header is never part of the card, so list rows and tables own the full
 * card width.
 */
export function WorkspaceSurface({
  actions,
  children,
  className,
  contentClassName,
  density = 'comfortable',
  description,
  flush = false,
  framed = true,
  isLoading = false,
  loadingLabel = 'Loading card',
  loadingRows,
  title,
  toolbar,
  tone = 'default',
  ...props
}: WorkspaceSurfaceProps): ReactElement {
  const hasHeader = Boolean(title || description || actions);

  return (
    <section {...props} className={cn('flex flex-col', className)}>
      {hasHeader ? (
        <div className={cn('flex flex-col', HEADER_GAP_CLASSES[density])}>
          {/* Title row: actions always sit on one line with the title block. */}
          <div className="flex min-h-control-sm items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              {title ? (
                <h2
                  className={cn(
                    'font-semibold tracking-[-0.02em] text-foreground',
                    density === 'compact'
                      ? 'text-base'
                      : 'text-base sm:text-lg',
                  )}
                >
                  {title}
                </h2>
              ) : null}
            </div>
            {actions ? (
              <div className="flex shrink-0 flex-nowrap items-center gap-2">
                {actions}
              </div>
            ) : null}
          </div>
          {description ? (
            <p className="text-sm leading-6 text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
      ) : null}

      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col',
          framed
            ? FRAME_TONE_CLASSES[tone]
            : 'border-0 bg-transparent shadow-none',
          framed && flush && 'overflow-hidden',
          framed && !flush && CONTENT_GAP_CLASSES[density],
          !framed && 'gap-4',
          contentClassName,
        )}
        aria-busy={isLoading || undefined}
        data-slot="workspace-surface-body"
      >
        {toolbar}
        {isLoading && loadingRows ? (
          <>
            <span className="sr-only" role="status">
              {loadingLabel}
            </span>
            <ListRowsSkeleton
              rows={loadingRows.count}
              size={loadingRows.size}
            />
          </>
        ) : isLoading ? (
          <SkeletonCard
            className="h-48 flex-1"
            label={loadingLabel}
            showImage={false}
            showTitle={false}
            showDescription={false}
            showActions={false}
          />
        ) : (
          children
        )}
      </div>
    </section>
  );
}
