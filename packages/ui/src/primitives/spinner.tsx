import { ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ComponentPropsWithoutRef } from 'react';
import { spinnerVariants } from './spinner.variants';

export type SpinnerSize = ComponentSize | '2xl' | '3xl';
export type SpinnerTone = 'current' | 'foreground' | 'muted' | 'primary';

export interface SpinnerProps
  extends Omit<ComponentPropsWithoutRef<'output'>, 'size'> {
  size?: SpinnerSize;
  tone?: SpinnerTone;
  ariaLabel?: string;
}

/**
 * The one rotating ring: inline in a button or beside a label, and inside
 * `Loading` for a region or page. Pick `size` and `tone`; `className` is for
 * layout (margins, position) only.
 */
export default function Spinner({
  size = ComponentSize.MD,
  ariaLabel = 'Loading',
  className = '',
  tone,
  ...props
}: SpinnerProps = {}) {
  return (
    <output
      className={cn(spinnerVariants({ size, tone }), className)}
      aria-label={ariaLabel}
      {...props}
    >
      <span
        aria-hidden="true"
        className="block size-full animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
      />
    </output>
  );
}
