import { CardVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import {
  CARD_SURFACE_BASE_CLASS,
  CARD_SURFACE_VARIANT_CLASSES,
} from '@ui/styles/card-surface';
import type { HTMLAttributes, ReactNode, Ref } from 'react';

export interface WindowFrameProps extends HTMLAttributes<HTMLElement> {
  /** Class for the content area under the chrome bar. */
  bodyClassName?: string;
  /** Rendered as a `figcaption` under the window. */
  caption?: ReactNode;
  children?: ReactNode;
  /** Hero-scale window: rounds the surface to `rounded-2xl`. */
  isMonument?: boolean;
  /** Mono label in the chrome bar, e.g. a route or file name. */
  label?: ReactNode;
  ref?: Ref<HTMLElement>;
  /** Right-aligned chrome bar slot for a badge or status. */
  trailing?: ReactNode;
}

/**
 * Product screenshot frame: a card surface with a desktop-window chrome bar.
 * The chrome stays neutral; colour inside the body still obeys the 4 doors.
 */
function WindowFrame({
  bodyClassName,
  caption,
  children,
  className,
  isMonument = false,
  label,
  ref,
  trailing,
  ...props
}: WindowFrameProps) {
  return (
    <figure className={cn('m-0', className)} ref={ref} {...props}>
      <div
        className={cn(
          CARD_SURFACE_BASE_CLASS,
          CARD_SURFACE_VARIANT_CLASSES[CardVariant.DEFAULT],
          'overflow-hidden',
          isMonument && 'rounded-2xl',
        )}
        data-slot="window-frame-surface"
      >
        <div
          className="flex h-8 items-center justify-between gap-3 border-b border-border bg-gray-100 px-3"
          data-slot="window-frame-chrome"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span
              aria-hidden="true"
              className="flex shrink-0 items-center gap-1.5"
              data-slot="window-frame-dots"
            >
              <span className="size-2 rounded-full bg-gray-500" />
              <span className="size-2 rounded-full bg-gray-500" />
              <span className="size-2 rounded-full bg-gray-500" />
            </span>
            {label ? (
              <span className="min-w-0 truncate font-mono text-2xs text-gray-800">
                {label}
              </span>
            ) : null}
          </div>
          {trailing ? (
            <div className="flex shrink-0 items-center">{trailing}</div>
          ) : null}
        </div>
        <div
          className={cn('relative', bodyClassName)}
          data-slot="window-frame-body"
        >
          {children}
        </div>
      </div>
      {caption ? (
        <figcaption className="mt-3 text-sm text-muted-foreground">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}

WindowFrame.displayName = 'WindowFrame';

export { WindowFrame };
