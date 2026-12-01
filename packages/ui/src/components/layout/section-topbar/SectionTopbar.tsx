'use client';

import { useSidebarNavigation } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { SectionTopbarProps } from '@genfeedai/props/ui/layout/section-topbar.props';
import { useOutputPaneHeader } from '@ui/layout/agent-output-layout/output-pane-header.context';
import {
  TopbarControlsContext,
  useTopbarSlot,
} from '@ui/primitives/topbar-slot.context';
import { createPortal } from 'react-dom';
import TopbarRefresh from './TopbarRefresh';

/**
 * SectionTopbar — the shared sub-topbar for app section pages.
 *
 * **App contract for local navigation + primary actions** (Discovery Socials,
 * Ads hub, Models, Admin list modules, Analytics date tools, etc.):
 * - full-bleed `border-b` that meets the shell edges
 * - the right cluster has ONE fixed order, enforced here by slot so a page
 *   cannot get it wrong: the "..." menu (`overflow`), Refresh (`refresh`),
 *   tabs (`tabs`), then the controls and the primary action last
 *   (`actions`, which a page fills through `SubbarControls`).
 * - when shell breadcrumb owns page identity (or `titleVisibility="sr-only"`):
 *   title is chrome-only; tabs + actions share one dense row
 * - when title is visible: title row (Refresh, ghost actions, controls),
 *   then the tab strip under it
 *
 * From `md` up the shell's top bar provides a slot ({@link useTopbarSlot}):
 * the bar's controls render there instead, in the same order, so the page has
 * no bar of its own. In the top bar a search field is an icon that opens the
 * field, Refresh shows only once the list may be stale, and every control is
 * the bar's 32px high.
 *
 * Prefer this over hand-rolled toolbars. Pages may render it directly, or let
 * {@link Container} emit it from `headerTabs` / promoted body `tabs` / `right`.
 */
export default function SectionTopbar({
  title,
  icon: Icon,
  actions,
  refresh,
  overflow,
  leading,
  tabs,
  titleVisibility = 'auto',
  forceVisible = false,
  className,
}: SectionTopbarProps) {
  const { hasCanonicalBreadcrumb } = useSidebarNavigation();
  const outputPaneHeader = useOutputPaneHeader();
  const topbarSlot = useTopbarSlot();
  const hasVisibleTitle =
    titleVisibility === 'visible'
      ? true
      : titleVisibility === 'sr-only'
        ? false
        : !hasCanonicalBreadcrumb;
  const hasLeading = Boolean(leading);
  const hasTabs = Boolean(tabs);
  const hasActions = Boolean(actions) || Boolean(overflow) || Boolean(refresh);
  const isBarVisible =
    forceVisible || hasVisibleTitle || hasLeading || hasTabs || hasActions;

  // The "..." menu, then Refresh: always the first controls of the right
  // cluster, in the same place on every page.
  const leadActionsNode = (
    <div
      className="flex shrink-0 items-center gap-1 empty:hidden"
      data-testid="section-topbar-icon-actions"
    >
      {overflow}
      {refresh}
    </div>
  );

  // Chrome-only title with no tools: do not paint an empty border-b strip,
  // unless the page has declared (via Container's `moduleChrome`) that this
  // bar is always present — then keep the shell mounted so it doesn't pop in
  // once content (tabs, actions, a resolved title) arrives.
  if (!isBarVisible) {
    return (
      <h1 className="sr-only" data-testid="section-topbar">
        {title}
      </h1>
    );
  }

  if (!hasVisibleTitle) {
    const controls = (
      <>
        {hasLeading ? (
          <div
            data-testid="section-topbar-leading"
            className="mr-auto flex min-w-0 shrink-0 items-center"
          >
            {leading}
          </div>
        ) : null}
        {hasActions || hasTabs ? (
          <div
            data-testid="section-topbar-actions"
            className={cn(
              'flex items-center gap-2',
              actions || hasTabs
                ? cn(
                    'min-w-0 flex-wrap justify-end',
                    hasLeading ? 'flex-auto' : 'flex-1',
                  )
                : 'shrink-0',
            )}
          >
            {leadActionsNode}
            {hasTabs ? (
              <div
                data-testid="section-topbar-tabs"
                className="min-w-0 max-w-full overflow-x-auto scrollbar-thin"
              >
                {tabs}
              </div>
            ) : null}
            {actions}
          </div>
        ) : null}
      </>
    );

    // Inside an output pane the controls join the pane's own header, so the
    // pane has one bar. Until that header mounts there is nothing to paint.
    if (outputPaneHeader) {
      return (
        <>
          <div className="sr-only" data-testid="section-topbar">
            <h1>{title}</h1>
          </div>
          {outputPaneHeader.slot
            ? createPortal(controls, outputPaneHeader.slot)
            : null}
        </>
      );
    }

    // The shell's top bar has a slot for the page's controls: render them
    // there and paint no bar. Until the slot mounts there is nothing to paint.
    if (topbarSlot) {
      return (
        <>
          <h1 className="sr-only">{title}</h1>
          {topbarSlot.element
            ? createPortal(
                <TopbarControlsContext.Provider value>
                  <div
                    className="flex items-center gap-1.5"
                    data-testid="section-topbar"
                  >
                    {hasLeading ? (
                      <div
                        className="flex items-center gap-1.5"
                        data-testid="section-topbar-leading"
                      >
                        {leading}
                      </div>
                    ) : null}
                    {hasActions || hasTabs ? (
                      <div
                        // Controls take the bar's 32px height, like its icons.
                        className="flex items-center gap-1.5 [&_button]:h-8"
                        data-testid="section-topbar-actions"
                      >
                        <div
                          className="flex shrink-0 items-center gap-1.5 empty:hidden"
                          data-testid="section-topbar-icon-actions"
                        >
                          {overflow}
                          {refresh ? (
                            <TopbarRefresh>{refresh}</TopbarRefresh>
                          ) : null}
                        </div>
                        {hasTabs ? (
                          <div data-testid="section-topbar-tabs">{tabs}</div>
                        ) : null}
                        {actions}
                      </div>
                    ) : null}
                  </div>
                </TopbarControlsContext.Provider>,
                topbarSlot.element,
              )
            : null}
        </>
      );
    }

    return (
      <div
        data-testid="section-topbar"
        className={cn('w-full border-b border-border', className)}
      >
        <h1 className="sr-only">{title}</h1>
        <div
          className={cn(
            // 48px like the app topbar and inspector header, so dividers line
            // up across columns; also keeps forced-visible empty bars (loading
            // / error states) the height of a populated row. `flex-wrap`: a
            // busy header (leading search + a full actions cluster) can
            // exceed the row's width once the workspace inspector reserves
            // its own column — without it, `tabs`' `min-w-0` absorbs all the
            // overflow and can collapse to 0px (#5400), hiding the tabs
            // entirely instead of dropping them to their own line.
            'flex min-h-12 w-full flex-wrap items-center justify-end gap-3 px-4 py-1.5 sm:px-6',
            !hasLeading && !hasTabs && hasActions && 'justify-end',
          )}
        >
          {controls}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="section-topbar"
      className={cn('w-full border-b border-border', className)}
    >
      <div
        className={cn(
          'flex w-full items-center gap-3 px-6 py-2',
          hasActions ? 'justify-between' : 'justify-start',
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          {hasLeading ? (
            <div
              data-testid="section-topbar-leading"
              className="flex shrink-0 items-center"
            >
              {leading}
            </div>
          ) : null}
          <div className="flex min-w-0 items-baseline gap-2.5">
            <div className="flex items-center gap-2">
              {Icon ? (
                <Icon className="size-4 flex-shrink-0 text-foreground/60" />
              ) : null}
              <h1 className="whitespace-nowrap text-sm font-semibold tracking-tight">
                {title}
              </h1>
            </div>
          </div>
        </div>

        {hasActions ? (
          <div
            data-testid="section-topbar-actions"
            className="flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2"
          >
            {leadActionsNode}
            {actions}
          </div>
        ) : null}
      </div>

      {hasTabs ? (
        <div
          data-testid="section-topbar-tabs"
          className="flex justify-end overflow-x-auto px-6 pb-1.5 scrollbar-thin"
        >
          {tabs}
        </div>
      ) : null}
    </div>
  );
}
