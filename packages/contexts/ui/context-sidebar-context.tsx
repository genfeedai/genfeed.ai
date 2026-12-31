'use client';

import type {
  ContextSidebarContextValue,
  ContextSidebarOutletProps,
  ContextSidebarPanelProps,
  ContextSidebarProviderProps,
  ContextSidebarRegistration,
  ContextSidebarSelection,
  ContextSidebarSelectionOrigin,
  ContextSidebarViews,
} from '@props/ui/context-sidebar.props';
import {
  createContext,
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
  // The last one registered is in front; the others wait behind it, so an asset
  // that stays selected across pages returns when a page's own record goes.
  const [registrations, setRegistrations] = useState<
    readonly ActiveRegistration[]
  >([]);
  const active = registrations.at(-1) ?? null;
  const [isOpen, setIsOpen] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [desktopTarget, setDesktopTarget] = useState<HTMLElement | null>(null);
  const [mobileTarget, setMobileTarget] = useState<HTMLElement | null>(null);
  const [views, setViews] = useState<ContextSidebarViews | null>(null);
  const activeRef = useRef<ActiveRegistration | null>(null);
  const shownRef = useRef(new WeakSet<ContextSidebarRegistration>());
  const isAutomaticHeldRef = useRef(isHoldingAutomaticSelections);
  const openedRef = useRef<{
    readonly key: string | null;
    readonly origin: ContextSidebarSelectionOrigin | null;
  }>({ key: null, origin: null });

  useLayoutEffect(() => {
    activeRef.current = active;
  }, [active]);

  const registration = active?.registration ?? null;
  const selection = registration?.selection ?? null;
  const activeKey = selectionKey(selection);
  const isOpenByDefault = selection?.isOpenByDefault !== false;
  const origin = selection?.origin ?? null;

  const registerSelection = useCallback(
    (registration: ContextSidebarRegistration) => {
      const token = Symbol(selectionKey(registration.selection) ?? 'selection');
      setRegistrations((current) => [...current, { registration, token }]);

      return () => {
        setRegistrations((current) =>
          current.filter((item) => item.token !== token),
        );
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

    // One that waited behind another page's record comes back as the panel is.
    const isReturning =
      registration !== null && shownRef.current.has(registration);
    if (registration) {
      shownRef.current.add(registration);
    }
    const isNewSelection = previous.key !== activeKey && !isReturning;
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
  }, [activeKey, isOpenByDefault, origin, registration]);

  const close = useCallback(() => {
    setIsOpen(false);
    setIsMobileOpen(false);
    activeRef.current?.registration.onClose();
  }, []);

  const hide = useCallback(() => {
    setIsOpen(false);
    setIsMobileOpen(false);
    const current = activeRef.current?.registration;
    (current?.onHide ?? current?.onClose)?.();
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

  const registerViews = useCallback((next: ContextSidebarViews) => {
    setViews(next);
    return () => setViews((current) => (current === next ? null : current));
  }, []);

  const portalTarget =
    isMobileOpen && mobileTarget ? mobileTarget : desktopTarget;

  const value = useMemo<ContextSidebarContextValue>(
    () => ({
      close,
      collapse,
      hide,
      holdAutomaticSelections,
      isMobileOpen,
      isOpen,
      portalTarget,
      registerSelection,
      registerViews,
      reveal,
      selection,
      setDesktopTarget,
      setIsMobileOpen,
      setMobileTarget,
      views,
    }),
    [
      close,
      collapse,
      hide,
      holdAutomaticSelections,
      isMobileOpen,
      isOpen,
      portalTarget,
      registerSelection,
      registerViews,
      reveal,
      selection,
      views,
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
  onHide,
  selection,
}: ContextSidebarPanelProps): ReactPortal | null {
  const contextSidebar = use(ContextSidebarContext);
  const registerSelection = contextSidebar?.registerSelection;
  const onCloseRef = useRef(onClose);
  const onHideRef = useRef(onHide);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
    onHideRef.current = onHide;
  }, [onClose, onHide]);

  const canHide = onHide !== undefined;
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
      ...(canHide ? { onHide: () => onHideRef.current?.() } : {}),
      selection: {
        id,
        isOpenByDefault,
        kind,
        origin,
        subtitle,
        title,
      },
    });
  }, [
    canHide,
    id,
    isOpenByDefault,
    kind,
    origin,
    registerSelection,
    subtitle,
    title,
  ]);

  // One Details tab: a record waiting behind another page's is not drawn.
  if (
    !selection ||
    !contextSidebar?.portalTarget ||
    selectionKey(contextSidebar.selection) !== selectionKey(selection)
  ) {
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
