import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Progress } from '@ui/primitives/progress';
import type { ReactElement, ReactNode } from 'react';

/** A non-zero value keeps a visible sliver, however small its share. */
const MIN_VISIBLE_PERCENT = 1;

export interface RankedBarRow {
  /** Series color as a CSS value. Rows without one use the neutral bar. */
  color?: string;
  /** Muted text after the value. */
  detail?: ReactNode;
  icon: ReactNode;
  id: string;
  label: string;
  /** Bar length, 0 to 100. */
  percent: number;
  value: string;
}

interface RankedBarRowsProps {
  ariaLabel: string;
  /** Layout only: margin, minimum height. */
  className?: string;
  rows: RankedBarRow[];
}

/** A ranking read as rows: who, how much, and a bar to compare them. */
export function RankedBarRows({
  ariaLabel,
  className,
  rows,
}: RankedBarRowsProps): ReactElement {
  return (
    <ul aria-label={ariaLabel} className={cn('space-y-5', className)}>
      {rows.map(({ color, detail, icon, id, label, percent, value }) => (
        <li className="flex items-center gap-3" key={id}>
          <span className="flex size-8 shrink-0 items-center justify-center">
            {icon}
          </span>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate text-foreground" title={label}>
                {label}
              </span>
              <span className="shrink-0 tabular-nums">
                <span className="font-semibold text-foreground">{value}</span>
                {detail ? (
                  <span className="ml-2 text-xs text-muted-foreground">
                    {detail}
                  </span>
                ) : null}
              </span>
            </div>
            {/* The numbers above already say what the bar shows. */}
            <div aria-hidden="true" style={{ color }}>
              <Progress
                size="sm"
                tone={color ? 'overlay' : 'neutral'}
                value={percent > 0 ? Math.max(percent, MIN_VISIBLE_PERCENT) : 0}
              />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
