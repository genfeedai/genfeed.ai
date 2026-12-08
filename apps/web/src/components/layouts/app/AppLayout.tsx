'use client';

import { SidebarNavigationProvider } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import ErrorBoundary from '@ui/display/error-boundary/ErrorBoundary';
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
import { ShellPanelToggleProvider } from '@/components/shell/topbar-leading/shell-panel-toggle.context';
import TopbarLeadingControls from '@/components/shell/topbar-leading/TopbarLeadingControls';
import type { AppLayoutProps } from '@/props/layout/app-layout.props';
import {
  SIDEBAR_TRANSITION_DURATION_MS,
  SIDEBAR_TRANSITION_EASING,
} from './app-layout.utils';
import CollapsedSidebarToggle from './CollapsedSidebarToggle';
import DesktopRail from './DesktopRail';
import DesktopSidebar from './DesktopSidebar';
import PageHeader from './PageHeader';
import { useAppLayout } from './useAppLayout';

const EMPTY_ARRAY: never[] = [];

export default function AppLayout({
  children,
  bannerComponent,
  menuComponent,
  railComponent,
  topbarComponent,
  providers,
  menuItems = EMPTY_ARRAY,
  breadcrumb,
  currentApp,
  orgSlug,
  brandSlug,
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
    isDesktop,
    isDesktopCollapsed,
    isDesktopNavigation,
    isSidebarOpen,
    isSidebarResizing,
    isTopbarTitlebar,
    layoutRootRef,
    layoutStyle,
    mainScrollRef,
    mobileMenuContent,
    mobileRailContent,
    mobileSidebarWidth,
    sidebarOffsetTransition,
    topbarProps,
  } = useAppLayout({
    brandSlug,
    currentApp,
    menuComponent,
    orgSlug,
    railComponent,
    topbarComponent,
  });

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

  // One panel (Slack style): one top bar across the window, the rail on the
  // window's own background with no border, and the menu, the page and the
  // side panel in one rounded panel split by 1px lines. The page owns its own
  // scroll (desktop only; mobile keeps document scrolling under the fixed
  // topbar).
  const hasChrome = Boolean(railComponent);
  // From `md` up every page starts with a header: its title, its main button
  // and one row of controls. Phones keep the page's own bar.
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
  const hasPageHeader =
    hasChrome && Boolean(topbarComponent) && isDesktopNavigation;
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
      isResizing={isSidebarResizing}
      onResizeKeyDown={handleSidebarResizeKeyDown}
      onResizeStart={handleSidebarResizeStart}
      width={desktopSidebarExpandedWidth}
    >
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
              cn(
                topbarContent
                  ? '[--shell-topbar-offset:var(--shell-topbar-height)]'
                  : '[--shell-topbar-offset:0px]',
                // Where the side panel sits: inside the shell's panel, under
                // the top bar, clear of its 1px border and 8px gutter.
                'md:[--shell-panel-bottom:9px] md:[--shell-panel-radius:11px] md:[--shell-panel-right:9px] md:[--shell-panel-top:calc(var(--shell-topbar-offset)+1px)]',
              ),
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
            // Mobile navigation drawer: app rail beside the module menu. The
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
                className="max-w-[85vw] flex-row border-r border-border bg-gray-100 p-0 md:hidden"
                placement="left"
                style={{
                  width: mobileMenuContent
                    ? `calc(${mobileSidebarWidth}px + var(--desktop-rail-width))`
                    : 'var(--desktop-rail-width)',
                }}
              >
                <DialogTitle className="sr-only">Navigation</DialogTitle>
                <DialogBody scrollable={false} className="flex h-full flex-row">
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
                    // The top bar runs the full window width; under it the
                    // panel sits beside the rail with an 8px gutter.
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
            style={{ transition: sidebarOffsetTransition }}
          >
            {topbarContent ? (
              <div
                data-testid="app-topbar-shell"
                className={cn(
                  'fixed top-0 right-0 left-0 z-50 h-[var(--shell-topbar-height)] border-b border-border bg-background',
                  hasChrome
                    ? 'md:static md:z-auto md:shrink-0 md:border-b-0'
                    : 'md:left-[calc(var(--desktop-rail-width)+var(--desktop-sidebar-width))] md:right-[var(--workspace-inspector-width,0px)]',
                )}
                style={{ top: 'var(--desktop-titlebar-height)' }}
              >
                {hasChrome ? (
                  <div className="flex h-full w-full">
                    <TopbarLeadingControls
                      hasHistoryControls={isDesktop}
                      sidebarToggle={desktopSidebarToggle}
                    />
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
                hasChrome &&
                  'md:min-h-0 md:pr-2 md:pb-2 md:pl-[var(--desktop-rail-width)]',
              )}
            >
              <div
                data-testid="app-content-panel"
                data-motion="layout"
                className={cn(
                  'flex flex-1 flex-col bg-background',
                  // Menu, page and side panel share one rounded panel; 1px
                  // lines divide them.
                  hasChrome &&
                    'md:min-h-0 md:flex-row md:overflow-hidden md:rounded-xl md:border md:border-border',
                )}
              >
                {hasChrome ? desktopSidebar : null}
                <main
                  ref={mainScrollRef}
                  data-testid="app-main-content"
                  className={cn(
                    'relative z-0 flex min-w-0 flex-1 flex-col bg-background',
                    // The side panel is fixed over the panel's right side; the
                    // page keeps clear of it.
                    hasChrome && 'md:mr-[var(--workspace-inspector-width,0px)]',
                    hasChrome &&
                      (topbarContent
                        ? 'pt-[calc(var(--desktop-titlebar-height)+var(--shell-topbar-height))] md:pt-0'
                        : 'pt-[var(--desktop-titlebar-height)] md:pt-0'),
                    hasChrome &&
                      !lockViewportHeight &&
                      'md:min-h-0 md:overflow-y-auto',
                    lockViewportHeight && 'min-h-0 overflow-hidden',
                  )}
                  data-scroll-container={hasChrome ? 'shell' : undefined}
                  style={
                    hasChrome
                      ? {
                          transition: `margin-right var(--workspace-inspector-transition-duration, ${SIDEBAR_TRANSITION_DURATION_MS}ms) ${SIDEBAR_TRANSITION_EASING}`,
                        }
                      : {
                          paddingTop: topbarContent
                            ? 'calc(var(--desktop-titlebar-height) + var(--shell-topbar-height))'
                            : 'var(--desktop-titlebar-height)',
                        }
                  }
                >
                  {bannerComponent ? (
                    <div className="shrink-0" data-testid="app-banner-shell">
                      {bannerComponent}
                    </div>
                  ) : null}
                  {hasPageHeader ? (
                    <PageHeader
                      onControlsElement={setControlsElement}
                      onIconActionsElement={setIconActionsElement}
                      onPrimaryElement={setPrimaryElement}
                      onSecondaryElement={setSecondaryElement}
                      onTitleElement={setTitleElement}
                      onToolsElement={setToolsElement}
                    />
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

  const shellContent = (
    <ShellPanelToggleProvider>{layoutContent}</ShellPanelToggleProvider>
  );

  return (
    <ErrorBoundary>
      {providers
        ? (cloneElement(providers as ReactElement<{ children: ReactNode }>, {
            children: shellContent,
          }) as ReactElement)
        : shellContent}
    </ErrorBoundary>
  );
}
