import { cn } from '@genfeedai/helpers';
import { Check } from 'lucide-react';
import type { ReactElement } from 'react';

export interface SelectionMarkProps {
  isChecked: boolean;
  /** `checkbox` for a multi-select row, `radio` for a single-choice row. */
  shape?: 'checkbox' | 'radio';
  /** `sm` sits in a dense `text-xs` row. */
  size?: 'default' | 'sm';
}

/**
 * The checked state of a row that is itself the control: a menu item, a
 * command option or a choice button. It is decorative (`aria-hidden`); the
 * row carries `aria-selected`, `aria-checked` or `aria-pressed`. A standalone
 * toggle uses `Checkbox` or `RadioGroupItem` instead, which are focusable
 * controls and must not sit inside another control.
 */
export function SelectionMark({
  isChecked,
  shape = 'checkbox',
  size = 'default',
}: SelectionMarkProps): ReactElement {
  const isSmall = size === 'sm';

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center border transition-colors',
        isSmall ? 'size-3.5' : 'size-4',
        shape === 'radio' ? 'rounded-full' : 'rounded-sm',
        isChecked
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-transparent',
      )}
      data-checked={isChecked || undefined}
      data-testid="selection-mark"
    >
      {isChecked && shape === 'radio' ? (
        <span
          className={cn(
            'rounded-full bg-primary-foreground',
            isSmall ? 'size-1' : 'size-1.5',
          )}
        />
      ) : null}
      {isChecked && shape === 'checkbox' ? (
        <Check size={isSmall ? 10 : 12} strokeWidth={3} />
      ) : null}
    </span>
  );
}
