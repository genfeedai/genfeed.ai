import type { TopbarProps } from '@genfeedai/props/navigation/topbar.props';
import { usePathname } from 'next/navigation';
import {
  type CSSProperties,
  cloneElement,
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useDesktopWindowChrome } from '@/hooks/ui/use-desktop-window-chrome/use-desktop-window-chrome';
import type { AppLayoutProps } from '@/props/layout/app-layout.props';
import {
  clampSidebarWidth,
  persistSidebarCollapsed,
  persistSidebarWidth,
  readPersistedSidebarCollapsed,
  readPersistedSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_TRANSITION_DURATION_MS,
  SIDEBAR_TRANSITION_EASING,
} from './app-layout.utils';

const SIDEBAR_COLLAPSED_WIDTH = 0;
/** Tailwind `md`: the width where the inline rail replaces the drawer. */
const DESKTOP_NAVIGATION_QUERY = '(min-width: 48rem)';

function subscribeDesktopNavigation(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const query = window.matchMedia(DESKTOP_NAVIGATION_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function getIsDesktopNavigation(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia(DESKTOP_NAVIGATION_QUERY).matches
    : true;
}

/** Server render assumes the desktop layout; phones correct it on hydration. */
function getServerIsDesktopNavigation(): boolean {
  return true;
}
/** Window chrome: one 32px control with equal 8px padding on each side. */
const SHELL_CONTROL_SIZE = 32;
const SHELL_CONTROL_INSET = 8;
export const APP_RAIL_WIDTH = SHELL_CONTROL_SIZE + SHELL_CONTROL_INSET * 2;
const DESKTOP_TITLEBAR_HEIGHT = 32;
/** Window-left edge to just past the macOS traffic lights (see main.ts). */
const DESKTOP_TRAFFIC_LIGHTS_WIDTH = 76;

type UseAppLayoutParams = Pick<
  AppLayoutProps,
  | 'menuComponent'
  | 'railComponent'
  | 'topbarComponent'
  | 'currentApp'
  | 'orgSlug'
  | 'brandSlug'
>;

export function useAppLayout({
  menuComponent,
  railComponent,
  topbarComponent,
  currentApp,
  orgSlug,
  brandSlug,
}: UseAppLayoutParams) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isDesktopCollapsed, setIsDesktopCollapsed] = useState(false);
  const [isSidebarPreferenceLoaded, setIsSidebarPreferenceLoaded] =
    useState(false);
  const [isSidebarResizing, setIsSidebarResizing] = useState(false);
  const initialMenuSidebarWidthRef = useRef(
    (menuComponent as ReactElement<{ sidebarWidth?: number }> | null)?.props
      ?.sidebarWidth,
  );
  // Seed from localStorage on the client so the first paint matches the
  // persisted rail width (avoids 280 → stored width flash after mount).
  const [sidebarExpandedWidth, setSidebarExpandedWidth] = useState(() => {
    const persistedWidth = readPersistedSidebarWidth();
    return persistedWidth !== null
      ? clampSidebarWidth(persistedWidth)
      : SIDEBAR_DEFAULT_WIDTH;
  });
  /** Layout root for CSS-var drag updates (no React re-render per pixel). */
  const layoutRootRef = useRef<HTMLDivElement | null>(null);
  /** The rounded block's page scroll container (desktop chrome). */
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const pathname = usePathname();

  // Next.js resets window scroll on navigation, but only scrolls a nested
  // container when the new segment's top is out of view. The rounded block owns
  // scroll on desktop, so start every route at the top (hash links excepted).
  // use-effect-audit: ignore drives a DOM element or browser API
  useEffect(() => {
    const main = mainScrollRef.current;
    if (!main || !pathname || window.location.hash) {
      return;
    }
    main.scrollTop = 0;
  }, [pathname]);
  const sidebarDragWidthRef = useRef(sidebarExpandedWidth);
  const sidebarDragCleanupRef = useRef<(() => void) | null>(null);

  // use-effect-audit: ignore keeps refs to the latest callbacks and values
  useEffect(() => {
    sidebarDragWidthRef.current = sidebarExpandedWidth;
  }, [sidebarExpandedWidth]);

  // Drop mid-drag listeners if the shell unmounts.
  // use-effect-audit: ignore releases timers, requests or subscriptions on unmount
  useEffect(() => {
    return () => {
      sidebarDragCleanupRef.current?.();
      sidebarDragCleanupRef.current = null;
    };
  }, []);

  const handleCloseSidebar = useCallback(() => {
    setIsSidebarOpen(false);
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarOpen((previous) => !previous);
  }, []);

  const handleToggleDesktopSidebar = useCallback(() => {
    setIsDesktopCollapsed((previous) => !previous);
  }, []);

  // use-effect-audit: ignore reads browser storage after mount so server and client markup match
  useEffect(() => {
    const persistedValue = readPersistedSidebarCollapsed();
    if (persistedValue !== null) {
      setIsDesktopCollapsed(persistedValue);
    }
    const persistedWidth = readPersistedSidebarWidth();
    if (persistedWidth !== null) {
      setSidebarExpandedWidth(clampSidebarWidth(persistedWidth));
    } else {
      // Seed from host menu prop (e.g. AppProtectedLayout) once per session.
      const hostWidth = initialMenuSidebarWidthRef.current;
      if (typeof hostWidth === 'number') {
        setSidebarExpandedWidth(clampSidebarWidth(hostWidth));
      }
    }
    setIsSidebarPreferenceLoaded(true);
    // Intentionally run once on mount — resizing is owned by localStorage + state,
    // and the host width seed is captured by the ref on the first render.
  }, []);

  // use-effect-audit: ignore writes to browser storage
  useEffect(() => {
    if (!isSidebarPreferenceLoaded) {
      return;
    }

    persistSidebarCollapsed(isDesktopCollapsed);
  }, [isDesktopCollapsed, isSidebarPreferenceLoaded]);

  // use-effect-audit: ignore writes to browser storage
  useEffect(() => {
    if (!isSidebarPreferenceLoaded) {
      return;
    }

    persistSidebarWidth(sidebarExpandedWidth);
  }, [isSidebarPreferenceLoaded, sidebarExpandedWidth]);

  // Cmd+B toggles sidebar
  // use-effect-audit: ignore subscribes to browser events
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isEditable =
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable;

      if (isEditable) {
        return;
      }

      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key === 'b') {
        e.preventDefault();
        handleToggleDesktopSidebar();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleToggleDesktopSidebar]);

  // use-effect-audit: ignore timer outside React
  useEffect(() => {
    const timeout = setTimeout(() => {
      handleCloseSidebar();
    }, 0);

    return () => clearTimeout(timeout);
  }, [handleCloseSidebar]);

  const hasMobileNavigation = Boolean(menuComponent || railComponent);
  // From `md` the rail and menu render inline and the top bar holds each
  // page's controls; below it the drawer and the page's own bar take over.
  const isDesktopNavigation = useSyncExternalStore(
    subscribeDesktopNavigation,
    getIsDesktopNavigation,
    getServerIsDesktopNavigation,
  );

  // The drawer is phone-only: close it when the viewport grows to the desktop
  // layout, where the rail and sidebar render inline.
  // use-effect-audit: ignore subscribes to browser events
  useEffect(() => {
    if (
      !hasMobileNavigation ||
      !isSidebarOpen ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }

    const query = window.matchMedia(DESKTOP_NAVIGATION_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        handleCloseSidebar();
      }
    };

    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, [handleCloseSidebar, hasMobileNavigation, isSidebarOpen]);

  const renderMenu = useCallback(
    (extraProps: Record<string, unknown> = {}) => {
      if (!menuComponent) {
        return null;
      }

      const element = menuComponent as ReactElement<{
        collapsedSidebarWidth?: number;
        currentApp?: string;
        isCollapsed?: boolean;
        mobileSidebarWidth?: number;
        onClose?: (...args: unknown[]) => void;
        onToggleCollapse?: () => void;
        sidebarWidth?: number;
      }>;
      const originalOnClose = element.props?.onClose;
      const extraOnClose = extraProps.onClose as
        | ((...args: unknown[]) => void)
        | undefined;

      return cloneElement(element, {
        ...(element.props as Record<string, unknown>),
        ...extraProps,
        currentApp,
        isCollapsed:
          (extraProps.isCollapsed as boolean | undefined) ?? isDesktopCollapsed,
        // Width is for mobile drawer / stories; desktop MenuShared fills the rail.
        sidebarWidth: sidebarExpandedWidth,
        // Only a menu that has something to close gets `onClose`: the desktop
        // rail has none, and a menu that is handed one renders its quick
        // actions as rows (the mobile drawer, which has no strip).
        onClose:
          extraOnClose || typeof originalOnClose === 'function'
            ? (...args: unknown[]) => {
                if (extraOnClose) {
                  extraOnClose(...args);
                }

                if (typeof originalOnClose === 'function') {
                  (originalOnClose as (...innerArgs: unknown[]) => void)(
                    ...args,
                  );
                }
              }
            : undefined,
        // The mobile drawer owns its close action and must not duplicate the
        // desktop collapse control inside its cloned menu tree.
        onToggleCollapse:
          extraProps.isCollapsed === false
            ? undefined
            : handleToggleDesktopSidebar,
      });
    },
    // Intentionally omit sidebarExpandedWidth: desktop rail width is a CSS var
    // updated during drag without re-cloning the menu tree every frame.
    [
      menuComponent,
      handleToggleDesktopSidebar,
      isDesktopCollapsed,
      currentApp,
      sidebarExpandedWidth,
    ],
  );

  const topbarProps: TopbarProps | undefined = useMemo(() => {
    if (!topbarComponent) {
      return undefined;
    }

    return {
      brandSlug,
      currentApp,
      isMenuOpen: isSidebarOpen,
      onMenuToggle: handleToggleSidebar,
      orgSlug,
    };
  }, [
    brandSlug,
    currentApp,
    handleToggleSidebar,
    isSidebarOpen,
    orgSlug,
    topbarComponent,
  ]);

  const menuElement = menuComponent as ReactElement<{
    collapsedSidebarWidth?: number;
    mobileSidebarWidth?: number;
    sidebarWidth?: number;
  }> | null;
  const desktopSidebarExpandedWidth = sidebarExpandedWidth;
  const desktopSidebarCollapsedWidth =
    menuElement?.props?.collapsedSidebarWidth ?? SIDEBAR_COLLAPSED_WIDTH;
  const mobileSidebarWidth =
    menuElement?.props?.mobileSidebarWidth ?? desktopSidebarExpandedWidth;
  const desktopSidebarWidth = menuComponent
    ? isDesktopCollapsed
      ? desktopSidebarCollapsedWidth
      : desktopSidebarExpandedWidth
    : 0;
  // On macOS the chrome topbar is the window titlebar: the traffic lights
  // float over its band, so the separate drag strip and its offset go away.
  // Elsewhere (no topbar, or a native frame) the strip keeps its 32px.
  const windowChrome = useDesktopWindowChrome();
  const isTopbarTitlebar =
    windowChrome.isMacDesktop &&
    Boolean(railComponent) &&
    Boolean(topbarComponent);
  const layoutStyle = {
    '--shell-topbar-height': `${APP_RAIL_WIDTH}px`,
    '--desktop-rail-width': `${railComponent ? APP_RAIL_WIDTH : 0}px`,
    '--desktop-sidebar-width': `${desktopSidebarWidth}px`,
    '--desktop-titlebar-height':
      windowChrome.isMacDesktop && !isTopbarTitlebar
        ? `${DESKTOP_TITLEBAR_HEIGHT}px`
        : '0px',
    '--desktop-traffic-lights-inset': windowChrome.hasInlineTrafficLights
      ? `${DESKTOP_TRAFFIC_LIGHTS_WIDTH}px`
      : '0px',
  } as CSSProperties;

  const publishSidebarWidthVar = useCallback((nextWidth: number): void => {
    const root = layoutRootRef.current;
    if (!root) {
      return;
    }
    root.style.setProperty('--desktop-sidebar-width', `${nextWidth}px`);
  }, []);

  const handleSidebarResizeStart = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (isDesktopCollapsed) {
        return;
      }

      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setIsSidebarResizing(true);
      const startX = event.clientX;
      const startWidth = sidebarDragWidthRef.current;

      const handlePointerMove = (moveEvent: PointerEvent): void => {
        const next = clampSidebarWidth(startWidth + moveEvent.clientX - startX);
        sidebarDragWidthRef.current = next;
        // CSS var only — DesktopSidebar + content offsets track without
        // re-cloning MenuShared every frame.
        publishSidebarWidthVar(next);
      };

      const handlePointerUp = (): void => {
        setIsSidebarResizing(false);
        setSidebarExpandedWidth(sidebarDragWidthRef.current);
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerUp);
        sidebarDragCleanupRef.current = null;
      };

      sidebarDragCleanupRef.current = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerUp);
      };

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handlePointerUp);
    },
    [isDesktopCollapsed, publishSidebarWidthVar],
  );

  const handleSidebarResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      const step = event.shiftKey ? 32 : 16;

      if (event.key === 'ArrowRight') {
        event.preventDefault();
        setSidebarExpandedWidth((current) => clampSidebarWidth(current + step));
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setSidebarExpandedWidth((current) => clampSidebarWidth(current - step));
      } else if (event.key === 'Home') {
        event.preventDefault();
        setSidebarExpandedWidth(SIDEBAR_MIN_WIDTH);
      } else if (event.key === 'End') {
        event.preventDefault();
        setSidebarExpandedWidth(SIDEBAR_MAX_WIDTH);
      }
    },
    [],
  );

  const desktopMenuContent = renderMenu();
  const mobileMenuContent = renderMenu({
    isCollapsed: false,
    onClose: handleCloseSidebar,
  });
  const mobileRailContent = railComponent
    ? cloneElement(railComponent as ReactElement<{ onNavigate?: () => void }>, {
        onNavigate: handleCloseSidebar,
      })
    : null;

  // `--desktop-sidebar-width` flips instantly when the rail is toggled, so any
  // consumer that offsets itself by that var must ease over the exact same
  // duration/easing as DesktopSidebar's own width animation. Otherwise the
  // content jumps to its final position a frame before the rail starts moving.
  // While dragging the rail, offsets track live without transition lag.
  const sidebarOffsetTransition = isSidebarResizing
    ? 'none'
    : `padding-left ${SIDEBAR_TRANSITION_DURATION_MS}ms ${SIDEBAR_TRANSITION_EASING}, padding-right ${SIDEBAR_TRANSITION_DURATION_MS}ms ${SIDEBAR_TRANSITION_EASING}, left ${SIDEBAR_TRANSITION_DURATION_MS}ms ${SIDEBAR_TRANSITION_EASING}, right ${SIDEBAR_TRANSITION_DURATION_MS}ms ${SIDEBAR_TRANSITION_EASING}`;
  return {
    desktopMenuContent,
    desktopSidebarCollapsedWidth,
    desktopSidebarExpandedWidth,
    handleCloseSidebar,
    handleSidebarResizeKeyDown,
    handleSidebarResizeStart,
    handleToggleDesktopSidebar,
    hasInlineTrafficLights: windowChrome.hasInlineTrafficLights,
    hasMobileNavigation,
    isDesktop: windowChrome.isDesktop,
    isDesktopCollapsed,
    isDesktopNavigation,
    isSidebarOpen,
    isSidebarResizing,
    isTopbarTitlebar,
    layoutRootRef: layoutRootRef as RefObject<HTMLDivElement | null>,
    mainScrollRef: mainScrollRef as RefObject<HTMLElement | null>,
    layoutStyle,
    mobileMenuContent,
    mobileRailContent,
    mobileSidebarWidth,
    sidebarOffsetTransition,
    topbarProps,
  };
}
