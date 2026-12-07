import { CardVariant } from '@genfeedai/contracts';
import type { SurfaceSummaryItem } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn';
import { Skeleton } from '@ui/primitives/skeleton';
import {
  CARD_SURFACE_BASE_CLASS,
  CARD_SURFACE_VARIANT_CLASSES,
} from '@ui/styles/card-surface';
import { DashboardGrid } from './DashboardGrid';

export type { SurfaceSummaryItem } from '@genfeedai/contracts/interfaces';

/**
 * Inline strips render *inside* the agent conversation thread, where a surface
 * gets one row and a deep link — never its whole UI. The cap is enforced here
 * rather than by review so no call site can widen it by accident.
 */
const INLINE_ITEM_LIMIT = 3;
const PAGE_ITEM_LIMIT = 4;

function isSupportedAccent(value: unknown): value is string {
  return typeof value === 'string';
}

const DENSITY = {
  comfortable: {
    accent: 'text-sm leading-6 text-muted-foreground',
    body: 'flex h-full flex-col justify-between gap-6 p-5',
    card: 'min-h-[136px]',
    label:
      'text-2xs font-semibold uppercase tracking-label text-muted-foreground',
    value: 'text-3xl font-semibold tracking-[-0.02em] text-foreground',
  },
  compact: {
    accent: 'text-2xs text-muted-foreground',
    body: 'p-4',
    card: '',
    label:
      'text-2xs font-medium uppercase tracking-label text-muted-foreground',
    value: 'text-2xl font-semibold tracking-[-0.02em] text-foreground',
  },
} as const;

interface SurfaceSummaryStripProps {
  className?: string;
  density?: keyof typeof DENSITY;
  items: readonly SurfaceSummaryItem[];
  testId?: string;
  /**
   * `page` is a standalone SaaS surface (up to four metrics). `inline` is the
   * capped row a surface is allowed to project into the agent conversation.
   */
  variant?: 'inline' | 'page';
}

/**
 * The one summary-metric row for every surface. Replaces the four
 * near-identical local strips that had drifted apart (workspace, overview,
 * campaigns, desktop mission control).
 */
export function SurfaceSummaryStrip({
  className,
  density = 'compact',
  items,
  testId,
  variant = 'page',
}: SurfaceSummaryStripProps) {
  const limit = variant === 'inline' ? INLINE_ITEM_LIMIT : PAGE_ITEM_LIMIT;
  const visibleItems = items.slice(0, limit);
  const styles = DENSITY[density];

  if (visibleItems.length === 0) {
    return null;
  }

  return (
    <section className={className} data-testid={testId}>
      <DashboardGrid cols={visibleItems.length >= 4 ? 4 : 3}>
        {visibleItems.map((item) => {
          const accent = isSupportedAccent(item.accent)
            ? item.accent
            : undefined;

          return (
            <div
              key={item.label}
              aria-busy={item.isLoading || undefined}
              className={cn(
                CARD_SURFACE_BASE_CLASS,
                CARD_SURFACE_VARIANT_CLASSES[CardVariant.DEFAULT],
                styles.card,
                styles.body,
                item.tone,
              )}
            >
              <div className="flex items-start justify-between gap-3">
                {item.isLoading ? (
                  <Skeleton
                    aria-busy={false}
                    aria-hidden="true"
                    className="h-8 w-16"
                  />
                ) : (
                  <div className={styles.value}>{item.value}</div>
                )}
                {item.icon ? (
                  <span aria-hidden="true" className="shrink-0">
                    {item.icon}
                  </span>
                ) : null}
              </div>
              <p className={cn('mt-1', styles.label)}>{item.label}</p>
              {item.isLoading ? (
                <Skeleton
                  aria-busy={false}
                  aria-hidden="true"
                  className="mt-2 h-3 w-28"
                />
              ) : accent ? (
                <p className={cn('mt-1.5', styles.accent)}>{accent}</p>
              ) : null}
            </div>
          );
        })}
      </DashboardGrid>
    </section>
  );
}

export default SurfaceSummaryStrip;
