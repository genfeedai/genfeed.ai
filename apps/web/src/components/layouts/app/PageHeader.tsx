'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useLayoutEffect, useRef } from 'react';

type PageHeaderProps = {
  isPinned: boolean;
  onControlsElement: (element: HTMLElement | null) => void;
  onIconActionsElement: (element: HTMLElement | null) => void;
  onPrimaryElement: (element: HTMLElement | null) => void;
  onSecondaryElement: (element: HTMLElement | null) => void;
  onTitleElement: (element: HTMLElement | null) => void;
  onToolsElement: (element: HTMLElement | null) => void;
};

/**
 * The top of every page: the page's title on the left with all
 * of its buttons to the right, always in the same order ("..." menu and
 * Refresh, secondary actions, then tabs, Filters, views and date range when
 * the page has no search, main button last). A page with a search gets one full-width
 * row for it, with Filters, the views and the date range; a page without one
 * has no second row. The page fills it through `SectionTopbar` (see
 * `page-header-slot.context`); it paints nothing for a page without a title.
 * The title gives way first, down to a readable width; buttons that still do
 * not fit move under it and wrap, so none is ever cut off at the page's edge.
 * When the page narrows (a phone, or the side panel opens) the groups
 * dissolve into one flow, so each button takes the first free place: the
 * buttons fill the title's row, then the tabs, Filters and the date range share
 * a row. The search takes the full width and its controls sit under it.
 *
 * From `md` up (`isPinned`) the header sticks to the top of the scrolling
 * panel. On phones it stays above a page that scrolls inside the workspace
 * shell, and scrolls away with any other page. While pinned it publishes its
 * height as `--pinned-topbar-height` on that panel. A table's pinned column
 * header (`AppTable`) stops right under it instead of sliding beneath it.
 */
export default function PageHeader({
  isPinned,
  onControlsElement,
  onIconActionsElement,
  onPrimaryElement,
  onSecondaryElement,
  onTitleElement,
  onToolsElement,
}: PageHeaderProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const bar = rootRef.current;
    const panel = bar?.parentElement;
    if (!isPinned || !bar || !panel) {
      return;
    }

    const publishHeight = () => {
      panel.style.setProperty(
        '--pinned-topbar-height',
        `${bar.offsetHeight}px`,
      );
    };
    publishHeight();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        panel.style.removeProperty('--pinned-topbar-height');
      };
    }
    const observer = new ResizeObserver(publishHeight);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      panel.style.removeProperty('--pinned-topbar-height');
    };
  }, [isPinned]);

  // Next 16 cacheComponents keeps the previous route mounted in a hidden
  // React Activity; React hides its portaled title and tools here with an
  // inline `display: none`. Only visible content may show the header,
  // otherwise the last route's hidden title leaves an empty band on top.
  return (
    <>
      <div
        ref={rootRef}
        className={cn(
          "@container hidden shrink-0 bg-background px-5 pb-1 pt-5 sm:px-6 has-[[data-testid=page-header-title]:not([style*='display:_none'])]:block",
          isPinned && 'sticky top-0 z-20',
        )}
        data-testid="page-header"
      >
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2 @max-[640px]:justify-start @max-[640px]:gap-x-2">
          <div
            className="min-w-0 flex-1 basis-40 @max-[640px]:min-w-min @max-[640px]:max-w-full @max-[640px]:basis-32"
            data-testid="page-header-title-slot"
            ref={onTitleElement}
          />
          <div
            className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2 @max-[640px]:contents"
            data-testid="page-header-actions"
          >
            <div
              className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1 empty:hidden @max-[640px]:contents"
              data-testid="page-header-icon-actions"
              ref={onIconActionsElement}
            />
            <div
              className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2 empty:hidden @max-[640px]:contents"
              data-testid="page-header-secondary"
              ref={onSecondaryElement}
            />
            <div
              className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2 empty:hidden @max-[640px]:order-3 @max-[640px]:justify-start"
              data-testid="page-header-controls"
              ref={onControlsElement}
            />
            <div
              className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2 empty:hidden @max-[640px]:order-1"
              data-testid="page-header-primary"
              ref={onPrimaryElement}
            />
          </div>
        </div>
        <div
          className="flex items-center justify-between gap-x-3 gap-y-2 has-[>*:not(:empty):not([style*='display:_none'])]:mt-3 @max-[640px]:flex-col @max-[640px]:items-stretch"
          data-testid="page-header-tools"
          ref={onToolsElement}
        />
      </div>
      {/* Fades the page out under the pinned header. It sits below a pinned
        table header (`z-10` and up), which stays crisp. */}
      {isPinned ? (
        <div
          aria-hidden="true"
          className="pointer-events-none sticky top-[var(--pinned-topbar-height,0px)] z-[5] h-0 shrink-0"
          data-testid="page-header-fade"
        >
          <div className="scroll-fade-strip" />
        </div>
      ) : null}
    </>
  );
}
