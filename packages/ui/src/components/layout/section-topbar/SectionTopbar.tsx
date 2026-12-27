'use client';

import { useSidebarNavigation } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { SectionTopbarProps } from '@genfeedai/props/ui/layout/section-topbar.props';
import { useOutputPaneHeader } from '@ui/layout/agent-output-layout/output-pane-header.context';
import ParentPageLink from '@ui/navigation/parent-page-link/ParentPageLink';
import { usePageHeaderSlot } from '@ui/primitives/page-header-slot.context';
import { createPortal } from 'react-dom';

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
 * The shell has a page header ({@link usePageHeaderSlot}): the
 * title on the left with all of the page's buttons to its right (the "..." menu
 * and Refresh, then `SubbarControls` `secondaryActions` and `primaryAction`),
 * and one full-width row under it for the search with its Filters, the views
 * and the date range. A page without a search (no `leading`) has no second
 * row: its tabs, Filters, views and date range sit right of the title too.
 * The bar's controls render there, so the page has no bar of its own and the
 * top bar keeps only the switchers and the account icons. Inside an agent
 * output pane there is no page header title (the top bar breadcrumb names the
 * page) and the controls stay in the pane's own header.
 *
 * On phones the top bar has no breadcrumb, so a detail page's
 * {@link ParentPageLink} sits above its title, or first in the pane's header.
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
  isTitleInBreadcrumb = false,
  forceVisible = false,
  className,
}: SectionTopbarProps) {
  const { hasCanonicalBreadcrumb } = useSidebarNavigation();
  const outputPaneHeader = useOutputPaneHeader();
  const pageHeader = usePageHeaderSlot();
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

  // The controls in one row: the pane header of an agent output column, or the
  // bar's own row when the title is chrome-only.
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

  const pageTitleNode = pageHeader?.titleElement
    ? createPortal(
        <>
          <ParentPageLink />
          <h1
            className="break-words text-2xl font-semibold tracking-tight text-foreground"
            data-in-breadcrumb={isTitleInBreadcrumb || undefined}
            data-testid="page-header-title"
          >
            {title}
          </h1>
        </>,
        pageHeader.titleElement,
      )
    : null;

  // A bar inside an agent output pane: the top bar breadcrumb names the page,
  // so the two-column layout paints no title of its own, and the controls
  // belong to the pane, so they join the pane's own header.
  if (pageHeader && outputPaneHeader) {
    return (
      <>
        <h1 className="sr-only" data-testid="section-topbar-title">
          {title}
        </h1>
        {outputPaneHeader.slot
          ? createPortal(
              <>
                <ParentPageLink />
                {controls}
              </>,
              outputPaneHeader.slot,
            )
          : null}
      </>
    );
  }

  // The shell's page header: the title always shows there, every button of the
  // page sits right of it ("..." menu and Refresh first; the page's secondary
  // and main buttons reach their own places through `SubbarControls`), and the
  // search with its Filters fills the full-width row under it. Until the header
  // mounts there is nothing to paint.
  if (pageHeader) {
    // Only a search earns the row under the title. Without one, the tabs sit
    // on the title row right after the "..." menu and Refresh, before the
    // page's buttons: the same order as the bar's own right cluster.
    const hasLeft = hasLeading;
    const hasTitleRowTabs = hasTabs && !hasLeft;
    const hasIconActions = Boolean(overflow) || Boolean(refresh);
    const hasActionControls = Boolean(actions);
    return (
      <>
        {pageTitleNode}
        {pageHeader.iconActionsElement && (hasIconActions || hasTitleRowTabs)
          ? createPortal(
              <>
                {overflow}
                {refresh}
                {hasTitleRowTabs ? (
                  <div
                    // On a phone they follow the page's buttons, on the row
                    // Filters and the date range share.
                    className="order-last ml-1 min-w-0 @max-[640px]:order-2 @max-[640px]:ml-0 @max-[640px]:max-w-full"
                    data-testid="section-topbar-tabs"
                  >
                    {tabs}
                  </div>
                ) : null}
              </>,
              pageHeader.iconActionsElement,
            )
          : null}
        {!hasLeft && hasActionControls && pageHeader.controlsElement
          ? createPortal(actions, pageHeader.controlsElement)
          : null}
        {pageHeader.toolsElement && hasLeft
          ? createPortal(
              <>
                <div
                  className={cn(
                    'flex min-w-0 flex-1 items-center gap-2 @max-[640px]:w-full @max-[640px]:flex-wrap @max-[640px]:[&>*:first-child]:max-w-none',
                    // The search keeps a usable width: tabs that do not fit
                    // beside it take their own line.
                    hasTabs
                      ? 'flex-wrap [&>*:first-child]:flex-[1_1_20rem]'
                      : '[&>*:first-child]:w-full @max-[640px]:[&>*:first-child]:flex-1',
                  )}
                  data-testid="section-topbar-leading"
                >
                  {leading}
                  {hasTabs ? (
                    <div
                      className="min-w-0 max-w-full"
                      data-testid="section-topbar-tabs"
                    >
                      {tabs}
                    </div>
                  ) : null}
                </div>
                {hasActionControls ? (
                  <div
                    className="ml-auto flex shrink-0 items-center justify-end gap-2 empty:hidden @max-[640px]:ml-0 @max-[640px]:w-full @max-[640px]:flex-wrap @max-[640px]:justify-start"
                    data-testid="section-topbar-actions"
                  >
                    {actions}
                  </div>
                ) : null}
              </>,
              pageHeader.toolsElement,
            )
          : null}
      </>
    );
  }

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
