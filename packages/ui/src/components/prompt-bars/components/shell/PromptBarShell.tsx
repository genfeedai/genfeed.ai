import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';

/**
 * Only the background softens in dark mode. Text, controls and the border
 * keep their own opacity.
 */
export const PROMPT_BAR_SURFACE_CLASS =
  'overflow-hidden rounded-[var(--radius-workspace-composer)] border border-border bg-composer';

export interface PromptBarShellProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Optional notice pinned inside the shell (model gate, credits, etc.).
   * Prefer this over floating alerts above the bar.
   */
  banner?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Forwards its ref to the shell element: React 18 does not pass `ref` as a prop. */
const PromptBarShell = forwardRef<HTMLDivElement, PromptBarShellProps>(
  function PromptBarShell({ banner, children, className = '', ...props }, ref) {
    return (
      <div
        {...props}
        ref={ref}
        className={cn(
          // No bg here: callers pass PROMPT_BAR_SURFACE_CLASS or their own fill.
          'relative',
          className,
        )}
      >
        {banner ? (
          <div
            className="border-b border-white/10"
            data-testid="prompt-bar-shell-banner"
          >
            {banner}
          </div>
        ) : null}
        {children}
      </div>
    );
  },
);

export default PromptBarShell;
