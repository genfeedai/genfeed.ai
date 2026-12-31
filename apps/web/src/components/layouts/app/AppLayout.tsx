'use client';

import { SidebarNavigationProvider } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogTitle,
} from '@ui/primitives/dialog';
import { PageHeaderSlotContext } from '@ui/primitives/page-header-slot.context';
import {
  cloneElement,
  type ReactElement,
  type ReactNode,
  Suspense,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import NavigationProgress from '@/components/shell/NavigationProgress';
import TopbarLeadingControls from '@/components/shell/topbar-leading/TopbarLeadingControls';
import { useSidePanel } from '@/components/side-panel/side-panel.context';
import type { AppLayoutProps } from '@/props/layout/app-layout.props';
import CollapsedSidebarToggle from './CollapsedSidebarToggle';
import DesktopRail from './DesktopRail';
import DesktopSidebar from './DesktopSidebar';
import PageHeader from './PageHeader';
import ScrollFadeStrip from './ScrollFadeStrip';
import { useAppLayout } from './useAppLayout';

export default function AppLayout({
  children,
  bannerComponent,
  menuComponent,
  railComponent,
  hasShellChrome = Boolean(railComponent),
  topbarComponent,
  providers,
  menuItems,
  breadcrumb,
  currentApp,
  orgSlug,
  brandSlug,
  sidebarHeader,
  isWorkspaceShell = false,
  lockViewportHeight = false,
}: AppLayoutProps) {
  const {
    desktopMenuContent,
    desktopSidebarCollapsedWidth,
    desktopSidebarExpandedWidth,
    handleCloseSidebar,
    handleSidebarResizeKeyDown,
    handleSidebarResizeStart,
    handleToggleDesktopSidebar,
    hasMobileNavigation,
    isBesideMenu,
    isDesktop,
    isDesktopCollapsed,
    isDesktopNavigation,
    isSidebarOpen,
    isTopbarTitlebar,
    layoutRootRef,
    layoutStyle,
    mainScrollRef,
    mobileMenuContent,
    mobileRailContent,
    mobileSidebarWidth,
    topbarProps,
  } = useAppLayout({
    brandSlug,
    currentApp,
    menuComponent,
    orgSlug,
    hasShellChrome,
    railComponent,
    topbarComponent,
  });

  const isPageCovered = useSidePanel()?.isFullWidth ?? false;

  // The drawer opens from a button elsewhere in the shell, not from a Dialog
  // trigger, so Radix has nothing to hand focus back to on close. Remember the
  // control that was focused as the drawer opened (a layout effect runs before
  // the dialog moves focus inside) and return focus there.
  const drawerOpenerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (
      isSidebarOpen &&
      active instanceof HTMLElement &&
      active !== document.body
    ) {
      drawerOpenerRef.current = active;
    }
  }, [isSidebarOpen]);

  // Three columns, edge to edge: the menu, the page and the side panel, each
  // full height, split by one 1px line. Their header rows are one clear strip
  // laid over the columns, so the menu and panel toggles never move. The page
  // owns its own scroll from `md` up, and at every width when
  // `lockViewportHeight` is set. Other pages scroll with the document on
  // phones, under the fixed topbar.
  const hasChrome = hasShellChrome;
  // Every page starts with a header: its title, its main button and one row
  // of controls.
  const [titleElement, setTitleElement] = useState<HTMLElement | null>(null);
  const [iconActionsElement, setIconActionsElement] =
    useState<HTMLElement | null>(null);
  const [secondaryElement, setSecondaryElement] = useState<HTMLElement | null>(
    null,
  );
  const [controlsElement, setControlsElement] = useState<HTMLElement | null>(
    null,
  );
  const [primaryElement, setPrimaryElement] = useState<HTMLElement | null>(
    null,
  );
  const [toolsElement, setToolsElement] = useState<HTMLElement | null>(null);
  const hasPageHeader = hasChrome && Boolean(topbarComponent);
  const pageHeaderSlotValue = useMemo(
    () =>
      hasPageHeader
        ? {
            controlsElement,
            iconActionsElement,
            primaryElement,
            secondaryElement,
            titleElement,
            toolsElement,
          }
        : null,
    [
      controlsElement,
      hasPageHeader,
      iconActionsElement,
      primaryElement,
      secondaryElement,
      titleElement,
      toolsElement,
    ],
  );
  const TopbarComponent = topbarComponent;
  const topbarContent =
    TopbarComponent && topbarProps ? (
      <TopbarComponent {...topbarProps} />
    ) : null;
  const desktopSidebarToggle = menuComponent
    ? { isCollapsed: isDesktopCollapsed, onToggle: handleToggleDesktopSidebar }
    : null;
  const desktopSidebar = menuComponent ? (
    <DesktopSidebar
      ariaLabel="Navigation"
      collapsedWidth={desktopSidebarCollapsedWidth}
      embedded={hasChrome}
      isCollapsed={isDesktopCollapsed}
      onResizeKeyDown={handleSidebarResizeKeyDown}
      onResizeStart={handleSidebarResizeStart}
      width={desktopSidebarExpandedWidth}
    >
      {hasChrome && topbarContent ? (
        // The menu's own header row, under the strip's toggle and Search.
        <div className="h-[var(--shell-topbar-height)] shrink-0" />
      ) : null}
      {isBesideMenu ? sidebarHeader : null}
      {desktopMenuContent}
    </DesktopSidebar>
  ) : null;

  const layoutContent = (
    <SidebarNavigationProvider
      breadcrumb={breadcrumb}
      hasCanonicalPageIdentity={Boolean(topbarContent)}
      items={menuItems}
    >
      <PageHeaderSlotContext.Provider value={pageHeaderSlotValue}>
        <div
          ref={layoutRootRef}
          className={cn(
            'overflow-x-hidden bg-background',
            hasChrome &&
              (topbarContent
                ? '[--shell-topbar-offset:var(--shell-topbar-height)]'
                : '[--shell-topbar-offset:0px]'),
            lockViewportHeight ? 'h-dvh overflow-hidden' : 'min-h-screen',
          )}
          data-desktop-titlebar={isTopbarTitlebar ? 'topbar' : undefined}
          data-shell-chrome={hasChrome ? 'true' : undefined}
          data-workspace-shell={isWorkspaceShell ? 'true' : undefined}
          style={layoutStyle}
        >
          {/* Search params are read on the client only; keep them out of the shell. */}
          <Suspense fallback={null}>
            <NavigationProgress />
          </Suspense>
          {railComponent ? <DesktopRail>{railComponent}</DesktopRail> : null}
          {menuComponent && !hasChrome ? (
            <>
              {/* Without a rail the menu stays a fixed column with its own
                  floating toggle. */}
              {desktopSidebar}
              {isDesktopCollapsed && !topbarContent ? (
                <CollapsedSidebarToggle onClick={handleToggleDesktopSidebar} />
              ) : null}
            </>
          ) : null}

          {hasMobileNavigation ? (
            // Mobile navigation drawer: the same menu as the desktop column. The
            // shared Dialog supplies the role, Escape, focus trap and focus
            // restore the old hand-built scrim lacked.
            <Dialog
              open={isSidebarOpen}
              onOpenChange={(isOpen) => {
                if (!isOpen) {
                  handleCloseSidebar();
                }
              }}
            >
              <DialogContent
                aria-describedby={undefined}
                onCloseAutoFocus={(event) => {
                  const opener = drawerOpenerRef.current;
                  if (opener?.isConnected) {
                    event.preventDefault();
                    opener.focus();
                  }
                }}
                className="max-w-[85vw] flex-row border-r border-border bg-menu p-0 md:hidden"
                placement="left"
                // The drawer renders in a portal, outside the layout root that
                // defines these variables.
                style={{
                  ...layoutStyle,
                  width: mobileMenuContent
                    ? `calc(${mobileSidebarWidth}px + var(--desktop-rail-width))`
                    : 'var(--desktop-rail-width)',
                }}
              >
                <DialogTitle className="sr-only">Navigation</DialogTitle>
                {/* min-w-0: a long message preview must truncate, not widen the
                    menu past the drawer. */}
                <DialogBody
                  scrollable={false}
                  className="flex h-full min-w-0 flex-row"
                >
                  {mobileRailContent ? (
                    <div
                      // The drawer keeps the topbar band clear (its close button
                      // sits there), so the rail begins below it.
                      className="flex h-full w-[var(--desktop-rail-width)] shrink-0 flex-col bg-foreground/5 pt-[var(--shell-topbar-height)]"
                      data-testid="mobile-app-rail"
                    >
                      {mobileRailContent}
                    </div>
                  ) : null}
                  {mobileMenuContent ? (
                    <div className="h-full min-w-0 flex-1 pt-[var(--shell-topbar-height)]">
                      {mobileMenuContent}
                    </div>
                  ) : null}
                </DialogBody>
              </DialogContent>
            </Dialog>
          ) : null}

          <section
            data-testid="app-content-shell"
            className={cn(
              'relative flex flex-col bg-background',
              hasChrome
                ? cn(
                    'md:pt-[var(--desktop-titlebar-height)]',
                    lockViewportHeight
                      ? 'h-dvh overflow-hidden'
                      : 'min-h-screen md:h-dvh md:min-h-0 md:overflow-hidden',
                  )
                : cn(
                    'md:pl-[calc(var(--desktop-rail-width)+var(--desktop-sidebar-width))] md:pr-[var(--workspace-inspector-width,0px)]',
                    lockViewportHeight
                      ? 'h-dvh overflow-hidden'
                      : 'min-h-screen',
                  ),
            )}
          >
            {topbarContent ? (
              <div
                data-testid="app-topbar-shell"
                className={cn(
                  'fixed top-0 right-0 left-0 z-50 h-[var(--shell-topbar-height)] border-b border-border bg-background',
                  hasChrome
                    ? // Clear and click-through from `md`: each column shows
                      // its own background, and only the controls take clicks.
                      'md:pointer-events-none md:absolute md:z-40 md:border-b-0 md:bg-transparent'
                    : 'md:left-[calc(var(--desktop-rail-width)+var(--desktop-sidebar-width))] md:right-[var(--workspace-inspector-width,0px)]',
                )}
                style={{ top: 'var(--desktop-titlebar-height)' }}
              >
                {hasChrome ? (
                  <div className="flex h-full w-full">
                    {/* As wide as the menu while it is open, so the page's
                        header starts where the page does. */}
                    <div
                      className="hidden shrink-0 md:block"
                      data-testid="topbar-menu-header"
                      style={{
                        minWidth:
                          'calc(var(--desktop-rail-width) + var(--desktop-sidebar-width))',
                      }}
                    >
                      <TopbarLeadingControls
                        hasHistoryControls={isDesktop}
                        sidebarToggle={desktopSidebarToggle}
                      />
                    </div>
                    <div className="h-full min-w-0 flex-1">{topbarContent}</div>
                  </div>
                ) : (
                  topbarContent
                )}
              </div>
            ) : null}

            <div
              className={cn(
                'flex flex-1 flex-col',
                lockViewportHeight && 'min-h-0',
                hasChrome && 'md:min-h-0',
                hasChrome &&
                  railComponent &&
                  'md:pl-[var(--desktop-rail-width)]',
              )}
            >
              <div
                data-testid="app-content-panel"
                className={cn(
                  'flex flex-1 flex-col bg-background',
                  lockViewportHeight && 'min-h-0',
                  hasChrome && 'md:min-h-0 md:flex-row md:overflow-hidden',
                )}
              >
                {hasChrome ? desktopSidebar : null}
                <main
                  ref={mainScrollRef}
                  data-testid="app-main-content"
                  className={cn(
                    'relative z-0 flex min-w-0 flex-1 flex-col bg-background',
                    // The side panel is fixed to the window's right edge; the
                    // page keeps clear of it.
                    hasChrome && 'md:mr-[var(--workspace-inspector-width,0px)]',
                    hasChrome &&
                      (topbarContent
                        ? // From `md` a margin, so the page scrolls below its
                          // header row and not under it. A page whose panes are
                          // full columns starts at the top and clears the row
                          // itself, unless a banner sits above it. An empty
                          // slot (the answered privacy question) is no banner.
                          'pt-[calc(var(--desktop-titlebar-height)+var(--shell-topbar-height))] md:mt-[var(--shell-topbar-height)] md:pt-0 md:not-has-[>[data-testid=app-banner-shell]>:not(:empty)]:has-[[data-full-height]]:mt-0 md:not-has-[>[data-testid=app-banner-shell]>:not(:empty)]:has-[[data-full-height]]:[--shell-page-clearance:var(--shell-topbar-height)]'
                        : 'pt-[var(--desktop-titlebar-height)] md:pt-0'),
                    hasChrome &&
                      !lockViewportHeight &&
                      'md:min-h-0 md:overflow-y-auto',
                    lockViewportHeight && 'min-h-0 overflow-hidden',
                  )}
                  data-scroll-container={hasChrome ? 'shell' : undefined}
                  style={
                    hasChrome
                      ? undefined
                      : {
                          paddingTop: topbarContent
                            ? 'calc(var(--desktop-titlebar-height) + var(--shell-topbar-height))'
                            : 'var(--desktop-titlebar-height)',
                        }
                  }
                >
                  {bannerComponent ? (
                    // One strip at a time: the first that has something to
                    // say hides the ones after it until it is gone.
                    <div
                      className="shrink-0 [&>:not(:empty)~*]:hidden"
                      data-testid="app-banner-shell"
                    >
                      {bannerComponent}
                    </div>
                  ) : null}
                  {hasPageHeader ? (
                    <PageHeader
                      isCovered={isPageCovered}
                      isPinned={isDesktopNavigation}
                      onControlsElement={setControlsElement}
                      onIconActionsElement={setIconActionsElement}
                      onPrimaryElement={setPrimaryElement}
                      onSecondaryElement={setSecondaryElement}
                      onTitleElement={setTitleElement}
                      onToolsElement={setToolsElement}
                    />
                  ) : null}
                  {/* A locked shell scrolls inside its own canvas, which
                      carries the fade there. */}
                  {hasPageHeader &&
                  isDesktopNavigation &&
                  !lockViewportHeight ? (
                    <ScrollFadeStrip />
                  ) : null}
                  {lockViewportHeight ? (
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                      {children}
                    </div>
                  ) : (
                    children
                  )}
                </main>
              </div>
            </div>
          </section>
        </div>
      </PageHeaderSlotContext.Provider>
    </SidebarNavigationProvider>
  );

  return (
    <ErrorBoundary>
      {providers
        ? (cloneElement(providers as ReactElement<{ children: ReactNode }>, {
            children: layoutContent,
          }) as ReactElement)
        : layoutContent}
    </ErrorBoundary>
  );
}
