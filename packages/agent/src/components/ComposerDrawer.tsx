import { cn } from '@genfeedai/helpers';
import type { ReactElement, ReactNode } from 'react';

/**
 * Hairlines between the shown sections of one level. Every wrapper that groups
 * drawer sections applies it to its own children, so a nested group joins its
 * neighbours the same way a top-level section does.
 */
export const COMPOSER_DRAWER_SECTIONS =
  '[&>:not(:empty)~:not(:empty)]:border-t [&>:not(:empty)~:not(:empty)]:border-border';

type ComposerDrawerProps = {
  children: ReactNode;
  className?: string;
  'data-composer-top-scroll'?: string;
};

/**
 * The one surface everything waiting on the prompt bar docks into: the
 * follow-up queue, notices, the task list, a pending question and a plan or
 * generation awaiting review. It is inset from the prompt and tucks its bottom
 * edge under it, so the sections never draw a frame of their own and only the
 * hairlines between them show. It hides itself when no section renders.
 */
export function ComposerDrawer({
  children,
  className,
  'data-composer-top-scroll': topScroll,
}: ComposerDrawerProps): ReactElement {
  return (
    <div
      className={cn(
        'relative z-0 mx-auto -mb-3 w-[calc(100%-1rem)] overflow-hidden rounded-t-2xl border border-b-0 border-border bg-card pb-4 shadow-sm',
        '[&:not(:has(>:not(:empty)))]:hidden',
        COMPOSER_DRAWER_SECTIONS,
        className,
      )}
      data-composer-drawer=""
      data-composer-top-scroll={topScroll}
      data-testid="composer-drawer"
    >
      {children}
    </div>
  );
}
