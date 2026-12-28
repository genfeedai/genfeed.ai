import { cn } from '@genfeedai/helpers';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Label } from '@ui/primitives/label';
import type { ReactNode } from 'react';
import { useId } from 'react';

export interface SettingsRowProps {
  /** Optional status pill placed next to the label (e.g. a Mixed badge). */
  badge?: ReactNode;
  /** The control: Select, Switch, Input, Button. */
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  /** Error or validation line under the control. */
  error?: ReactNode;
  /**
   * Id of the control, so the label names it. Leave it out when the control
   * names itself (a Switch with an `aria-label`) or is not a form field.
   */
  htmlFor?: string;
  /** Anchor target, so a deep link can scroll to the row. */
  id?: string;
  /**
   * Keeps the control beside the label at every width, for one as small as a
   * switch.
   */
  isInline?: boolean;
  /**
   * Puts the control under the label at full width, for a control too wide for
   * the right-hand column: a textarea, a list, a grid of options.
   */
  isStacked?: boolean;
  label: ReactNode;
}

/**
 * One setting: its name and help on the left, its control on the right. On a
 * narrow screen the control drops under the label. The row has no border or
 * background of its own: the section's surface pads it and rules it from the
 * next row.
 */
export default function SettingsRow({
  badge,
  children,
  className,
  description,
  error,
  htmlFor,
  id,
  isInline = false,
  isStacked = false,
  label,
}: SettingsRowProps) {
  const descriptionId = useId();

  return (
    <div
      id={id}
      className={cn(
        'grid min-w-0 scroll-mt-20 gap-2',
        isInline
          ? 'grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4'
          : !isStacked &&
              'sm:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] sm:items-center sm:gap-8',
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          {htmlFor ? (
            <Label htmlFor={htmlFor}>{label}</Label>
          ) : (
            <p className="text-sm font-medium leading-none">{label}</p>
          )}
          {badge}
        </div>
        {description ? (
          <p
            className="text-xs leading-snug text-muted-foreground"
            id={descriptionId}
          >
            {description}
          </p>
        ) : null}
      </div>
      <div
        className={cn(
          'flex min-w-0 flex-col gap-1.5',
          !isStacked && 'sm:items-end',
        )}
      >
        {children}
        {error ? (
          <InlineMessage size="xs" tone="error">
            {error}
          </InlineMessage>
        ) : null}
      </div>
    </div>
  );
}
