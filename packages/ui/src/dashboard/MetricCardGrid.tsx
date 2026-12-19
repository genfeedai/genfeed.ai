import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Children, type ReactElement, type ReactNode } from 'react';

export type MetricCardGridProps = {
  children: ReactNode;
  className?: string;
  /** Most tiles on one row. */
  columns?: 1 | 2 | 3 | 4 | 5 | 6;
  'data-testid'?: string;
};

// Each step keeps tiles at least 11rem wide once the gaps are taken off.
const COLUMN_STEPS = [
  { className: '@[24rem]:grid-cols-2', columns: 2 },
  { className: '@[36rem]:grid-cols-3', columns: 3 },
  { className: '@[48rem]:grid-cols-4', columns: 4 },
  { className: '@[60rem]:grid-cols-5', columns: 5 },
  { className: '@[72rem]:grid-cols-6', columns: 6 },
] as const;

/**
 * Steps up to `maxColumns`, without those that would leave one tile alone on
 * the last row. Keeps them all when every step would (three tiles, two columns).
 */
function getColumnClasses(tileCount: number, maxColumns: number): string[] {
  const steps = COLUMN_STEPS.filter(({ columns }) => columns <= maxColumns);
  const balanced = steps.filter(({ columns }) => tileCount % columns !== 1);

  return (balanced.length > 0 ? balanced : steps).map(
    ({ className }) => className,
  );
}

export function MetricCardGrid({
  children,
  className,
  columns = 2,
  'data-testid': dataTestId = 'metric-card-grid',
}: MetricCardGridProps): ReactElement {
  return (
    <div className={cn('@container', className)} data-testid={dataTestId}>
      <div
        className={cn(
          'grid grid-cols-1 gap-3',
          ...getColumnClasses(Children.toArray(children).length, columns),
        )}
      >
        {children}
      </div>
    </div>
  );
}
