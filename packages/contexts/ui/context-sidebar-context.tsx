'use client';

import type {
  ContextSidebarContextValue,
  ContextSidebarHeaderOutletProps,
  ContextSidebarHeaderSlotProps,
  ContextSidebarHeaderTargets,
  ContextSidebarOutletProps,
  ContextSidebarPanelProps,
  ContextSidebarProviderProps,
  ContextSidebarRegistration,
  ContextSidebarSelection,
  ContextSidebarSelectionOrigin,
} from '@props/ui/context-sidebar.props';
import {
  createContext,
  type ReactNode,
  type ReactPortal,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

/** Below `md` (phones) the rail is display:none and the sidebar renders as a drawer. */
export const CONTEXT_SIDEBAR_COMPACT_QUERY = '(max-width: 767px)';

const EMPTY_HEADER_TARGETS: ContextSidebarHeaderTargets = {
  desktop: null,
  mobile: null,
};

const ContextSidebarContext = createContext<ContextSidebarContextValue | null>(
  null,
);

type ActiveRegistration = {
  readonly registration: ContextSidebarRegistration;
  readonly token: symbol;
};

function selectionKey(
  selection: ContextSidebarSelection | null,
): string | null {
  return selection ? `${selection.kind}:${selection.id}` : null;
}

function isCompactViewport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(CONTEXT_SIDEBAR_COMPACT_QUERY).matches
  );
}

/**
 * One selection-driven right column for the whole app. Pages register what is
 * selected through `ContextSidebarPanel`; the shell renders the chrome and the
 * outlets the panel portals into. Sits above the topbar and the shell so the
 * topbar toggle and the rail share one state.
 */
export function ContextSidebarProvider({
  children,
  isHoldingAutomaticSelections = false,
}: ContextSidebarProviderProps) {
  const [active, setActive] = useState<ActiveRegistration | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [desktopTarget, setDesktopTarget] = useState<HTMLElement | null>(null);
  const [mobileTarget, setMobileTarget] = useState<HTMLElement | null>(null);
  const [headerTargets, setHeaderTargets] =
    useState<ContextSidebarHeaderTargets>(EMPTY_HEADER_TARGETS);
  const activeRef = useRef<ActiveRegistration | null>(null);
  const isAutomaticHeldRef = useRef(isHoldingAutomaticSelections);
  const openedRef = useRef<{
    readonly key: string | null;
    readonly origin: ContextSidebarSelectionOrigin | null;
  }>({ key: null, origin: null });

  useLayoutEffect(() => {
    activeRef.current = active;
  }, [active]);

  const selection = active?.registration.selection ?? null;
  const activeKey = selectionKey(selection);
  const isOpenByDefault = selection?.isOpenByDefault !== false;
  const origin = selection?.origin ?? null;

  const registerSelection = useCallback(
    (registration: ContextSidebarRegistration) => {
      const token = Symbol(selectionKey(registration.selection) ?? 'selection');
      setActive({ registration, token });

      return () => {
        setActive((current) => (current?.token === token ? null : current));
      };
    },
    [],
  );

  // Every new selection opens the sidebar; the same selection re-registering
  // (a title refresh, a new close handler) never fights a collapse. A tap on
  // the item the page had picked automatically is a new user selection.
  // use-effect-audit: ignore syncs the sidebar open state with the selection that opened it
  useEffect(() => {
    const previous = openedRef.current;
    openedRef.current = { key: activeKey, origin };

    if (!activeKey) {
      if (previous.key) {
        setIsOpen(false);
        setIsMobileOpen(false);
      }
      return;
    }

    const isNewSelection = previous.key !== activeKey;
    const isTapOnAutomaticSelection =
      !isNewSelection && previous.origin === 'automatic' && origin === 'user';
    if (!isNewSelection && !isTapOnAutomaticSelection) {
      return;
    }

    if (origin === 'automatic' && isAutomaticHeldRef.current) {
      setIsOpen(false);
      return;
    }

    if (isTapOnAutomaticSelection || isOpenByDefault) {
      setIsOpen(true);
    } else {
      setIsOpen(false);
    }
    // Automatic selections never pop the drawer over the page on mobile.
    setIsMobileOpen(
      (current) =>
        isCompactViewport() &&
        (current ||
          (origin === 'user' &&
            (isOpenByDefault || isTapOnAutomaticSelection))),
    );
  }, [activeKey, isOpenByDefault, origin]);

  const close = useCallback(() => {
    setIsOpen(false);
    setIsMobileOpen(false);
    activeRef.current?.registration.onClose();
  }, []);

  const reveal = useCallback(() => {
    if (!activeRef.current) {
      return;
    }
    setIsOpen(true);
    if (isCompactViewport()) {
      setIsMobileOpen(true);
    }
  }, []);

  const collapse = useCallback(() => {
    setIsOpen(false);
    setIsMobileOpen(false);
  }, []);

  const holdAutomaticSelections = useCallback((isHeld: boolean) => {
    isAutomaticHeldRef.current = isHeld;
  }, []);

  const setHeaderTarget = useCallback(
    (mode: 'desktop' | 'mobile', element: HTMLElement | null) => {
      setHeaderTargets((current) =>
        current[mode] === element ? current : { ...current, [mode]: element },
      );
    },
    [],
  );

  const portalTarget =
    isMobileOpen && mobileTarget ? mobileTarget : desktopTarget;

  const value = useMemo<ContextSidebarContextValue>(
    () => ({
      close,
      collapse,
      headerTargets,
      holdAutomaticSelections,
      isMobileOpen,
      isOpen,
      portalTarget,
      registerSelection,
      reveal,
      selection,
      setDesktopTarget,
      setHeaderTarget,
      setIsMobileOpen,
      setMobileTarget,
    }),
    [
      close,
      collapse,
      headerTargets,
      holdAutomaticSelections,
      isMobileOpen,
      isOpen,
      portalTarget,
      registerSelection,
      reveal,
      selection,
      setHeaderTarget,
    ],
  );

  return (
    <ContextSidebarContext value={value}>{children}</ContextSidebarContext>
  );
}

/** `null` outside the protected app frame (tests, public layouts). */
export function useContextSidebar(): ContextSidebarContextValue | null {
  return use(ContextSidebarContext);
}

/**
 * Registers the page's current selection and renders its detail into the
 * shell's context sidebar. Children stay in the page's React tree (the DOM is
 * portaled), so they keep every provider the page renders under.
 */
export function ContextSidebarPanel({
  children,
  onClose,
  selection,
}: ContextSidebarPanelProps): ReactPortal | null {
  const contextSidebar = use(ContextSidebarContext);
  const registerSelection = contextSidebar?.registerSelection;
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const hasOwnTitle = selection?.hasOwnTitle;
  const id = selection?.id;
  const isOpenByDefault = selection?.isOpenByDefault;
  const kind = selection?.kind;
  const origin = selection?.origin;
  const subtitle = selection?.subtitle;
  const title = selection?.title;

  useLayoutEffect(() => {
    if (!registerSelection || !id || !kind || !origin || title === undefined) {
      return;
    }

    return registerSelection({
      onClose: () => onCloseRef.current?.(),
      selection: {
        hasOwnTitle,
        id,
        isOpenByDefault,
        kind,
        origin,
        subtitle,
        title,
      },
    });
  }, [
    hasOwnTitle,
    id,
    isOpenByDefault,
    kind,
    origin,
    registerSelection,
    subtitle,
    title,
  ]);

  if (!selection || !contextSidebar?.portalTarget) {
    return null;
  }

  return createPortal(children, contextSidebar.portalTarget);
}

/** The DOM node a selected page's panel is portaled into. */
export function ContextSidebarOutlet({
  className,
  target = 'desktop',
  testId,
}: ContextSidebarOutletProps) {
  const contextSidebar = use(ContextSidebarContext);

  return (
    <div
      className={className}
      data-testid={testId}
      ref={
        target === 'mobile'
          ? contextSidebar?.setMobileTarget
          : contextSidebar?.setDesktopTarget
      }
    />
  );
}

/**
 * Puts controls in the sidebar header's title row instead of the scrolling
 * body. Renders in the page's React tree, so menu and button state keep every
 * provider the page has.
 */
export function ContextSidebarHeaderSlot({
  children,
}: ContextSidebarHeaderSlotProps): ReactNode {
  const contextSidebar = use(ContextSidebarContext);
  // Outside the protected frame there is no header to move into: render in place.
  if (!contextSidebar) {
    return children;
  }

  const { desktop, mobile } = contextSidebar.headerTargets;
  const target = contextSidebar.isMobileOpen && mobile ? mobile : desktop;

  return target ? createPortal(children, target) : null;
}

/** The DOM node a selected page's header controls are portaled into. */
export function ContextSidebarHeaderOutlet({
  className,
  target = 'desktop',
  testId,
}: ContextSidebarHeaderOutletProps) {
  const contextSidebar = use(ContextSidebarContext);
  const setHeaderTarget = contextSidebar?.setHeaderTarget;
  const ref = useCallback(
    (element: HTMLDivElement | null) => setHeaderTarget?.(target, element),
    [setHeaderTarget, target],
  );

  return <div className={className} data-testid={testId} ref={ref} />;
}
