'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Slot } from '@radix-ui/react-slot';
import { ArrowLeft, X } from 'lucide-react';
import {
  type ComponentProps,
  type ComponentPropsWithRef,
  createContext,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
  use,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { useModalContentGlobalSideEffectCleanup } from '../utils/modal-global-side-effects';
import { Button } from './button';

/** The area of a window modal that its dialogs take over, and how to join it. */
interface DialogWindowSlot {
  outlet: HTMLElement;
  /** Shows a dialog over the page. Returns what takes it off again. */
  show: (id: string, onEscape: (event: KeyboardEvent) => void) => () => void;
}

/**
 * A dialog opened from a window modal (Settings) never stacks a second modal
 * and never lands inside the page. Under this context every dialog takes over
 * the window's page area, with a Back button, and closing it brings the page
 * back as it was.
 */
const DialogWindowContext = createContext<DialogWindowSlot | null>(null);

const NO_TOP_DIALOG = { backLabel: '', id: null };

/** The dialog on top of the window; the ones under it stay mounted, hidden. */
const TopWindowDialogContext = createContext<{
  backLabel: string;
  id: string | null;
}>(NO_TOP_DIALOG);

/** The open window dialog: how its parts close it and name it. */
const WindowDialogContext = createContext<{
  close: () => void;
  id: string;
  titleId: string;
} | null>(null);

/**
 * Set by the window inside a modal: hands Escape to its top dialog and says
 * whether there was one, so Escape reaches the modal itself only once none is open.
 */
const CloseTopDialogContext = createContext<RefObject<
  ((event: KeyboardEvent) => boolean) | null
> | null>(null);

/** The mounted window, for dialogs whose React tree sits outside it. */
interface OpenWindow {
  slot: DialogWindowSlot;
  top: { backLabel: string; id: string | null };
}
let openWindow: OpenWindow | null = null;
const openWindowListeners = new Set<() => void>();

function setOpenWindow(next: OpenWindow | null): void {
  openWindow = next;
  for (const listener of openWindowListeners) {
    listener();
  }
}

function subscribeToOpenWindow(listener: () => void): () => void {
  openWindowListeners.add(listener);
  return () => {
    openWindowListeners.delete(listener);
  };
}

/**
 * The page area of a window modal. Place it inside the `DialogContent`: every
 * dialog its children open, and every one under a `DialogWindowBridge`, shows
 * here in place of them. The page stays mounted, so its state, scroll and
 * drafts are there again after Back.
 */
function DialogWindow({
  backLabel,
  children,
}: {
  backLabel: string;
  children: ReactNode;
}) {
  const [outlet, setOutlet] = useState<HTMLElement | null>(null);
  const [dialogs, setDialogs] = useState<
    { id: string; onEscape: (event: KeyboardEvent) => void }[]
  >([]);
  const closeTopRef = use(CloseTopDialogContext);
  const topDialog = dialogs.at(-1);
  const topId = topDialog?.id ?? null;

  const show = useCallback(
    (id: string, onEscape: (event: KeyboardEvent) => void) => {
      const opener = document.activeElement;
      setDialogs((current) => [...current, { id, onEscape }]);
      return () => {
        setDialogs((current) => current.filter((dialog) => dialog.id !== id));
        // Once the page is interactive again: an inert element takes no focus.
        // Only while focus fell back to something around the opener (the modal,
        // or the dialog now on top), not when an action already moved it.
        requestAnimationFrame(() => {
          if (
            opener instanceof HTMLElement &&
            opener.isConnected &&
            document.activeElement?.contains(opener)
          ) {
            opener.focus({ preventScroll: true });
          }
        });
      };
    },
    [],
  );
  const slot = useMemo(
    () => (outlet ? { outlet, show } : null),
    [outlet, show],
  );
  const top = useMemo(() => ({ backLabel, id: topId }), [backLabel, topId]);

  // use-effect-audit: ignore publishes the window to dialogs outside its tree
  useLayoutEffect(() => {
    if (!slot) return;
    setOpenWindow({ slot, top });
  }, [slot, top]);
  // use-effect-audit: ignore withdraws the window once it is gone
  useLayoutEffect(
    () => () => {
      if (openWindow?.slot === slot) {
        setOpenWindow(null);
      }
    },
    [slot],
  );

  // use-effect-audit: ignore hands Escape of the surrounding modal to the top dialog
  useLayoutEffect(() => {
    if (!closeTopRef) return;
    closeTopRef.current = (event) => {
      topDialog?.onEscape(event);
      return Boolean(topDialog);
    };
    return () => {
      closeTopRef.current = null;
    };
  }, [closeTopRef, topDialog]);

  return (
    <DialogWindowContext value={slot}>
      <TopWindowDialogContext value={top}>
        {/* Stacked by the grid, not by position: a pane of the page that covers
            the whole modal on a phone must still be placed against the modal. */}
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-hidden">
          <div
            className={cn(
              'col-start-1 row-start-1 flex min-h-0 min-w-0',
              topId !== null && 'invisible',
            )}
            data-testid="dialog-window-page"
            inert={topId !== null}
          >
            {children}
          </div>
          <div
            className={cn(
              'relative col-start-1 row-start-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain',
              topId === null && 'hidden',
            )}
            data-testid="dialog-window-outlet"
            ref={setOutlet}
          />
        </div>
      </TopWindowDialogContext>
    </DialogWindowContext>
  );
}

/**
 * For dialogs mounted at the root of the app (confirm, upload, upgrade): while
 * a window modal is open they take over its page area; otherwise they are the
 * modals they always were.
 */
function DialogWindowBridge({ children }: { children: ReactNode }) {
  const current = useSyncExternalStore(
    subscribeToOpenWindow,
    () => openWindow,
    () => null,
  );

  return (
    <DialogWindowContext value={current?.slot ?? null}>
      <TopWindowDialogContext value={current?.top ?? NO_TOP_DIALOG}>
        {children}
      </TopWindowDialogContext>
    </DialogWindowContext>
  );
}

function Dialog(props: ComponentProps<typeof DialogPrimitive.Root>) {
  const slot = use(DialogWindowContext);
  const id = useId();

  if (!slot) {
    return <DialogPrimitive.Root {...props} />;
  }
  if (!props.open) {
    return null;
  }
  return (
    <WindowDialogContext
      value={{
        close: () => props.onOpenChange?.(false),
        id,
        titleId: `${id}-title`,
      }}
    >
      {props.children}
    </WindowDialogContext>
  );
}

const DialogTrigger: typeof DialogPrimitive.Trigger = DialogPrimitive.Trigger;

const DialogPortal: typeof DialogPrimitive.Portal = DialogPrimitive.Portal;

function DialogClose(
  props: ComponentPropsWithRef<typeof DialogPrimitive.Close>,
) {
  const windowDialog = use(WindowDialogContext);

  if (!windowDialog) {
    return <DialogPrimitive.Close {...props} />;
  }
  const { asChild, onClick, ...rest } = props;
  const Component = asChild ? Slot : 'button';
  return (
    <Component
      {...rest}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          windowDialog.close();
        }
      }}
    />
  );
}

function DialogOverlay({
  ref,
  className,
  ...props
}: ComponentPropsWithRef<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      className={cn(
        'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] data-[state=closed]:animate-out data-[state=open]:animate-in', // design-system-allow-content-color -- modal scrim
        className,
      )}
      {...props}
    />
  );
}
DialogOverlay.displayName =
  DialogPrimitive.Overlay.displayName ?? 'DialogOverlay';

type DialogSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full' | 'window';

const DIALOG_SIZE_CLASSES: Record<DialogSize, string> = {
  full: 'h-[90vh] max-w-[95vw]',
  lg: 'max-w-2xl',
  md: 'max-w-lg',
  sm: 'max-w-sm',
  xl: 'max-w-4xl',
  '2xl': 'max-w-6xl',
  // One fixed window for content modals: it keeps its size from page to page.
  window: 'h-[min(760px,88dvh)] max-w-[min(1120px,calc(100vw-2rem))]',
};

type DialogPlacement = 'center' | 'left';

const DIALOG_PLACEMENT_CLASSES: Record<DialogPlacement, string> = {
  center:
    'top-1/2 left-1/2 max-h-[90dvh] w-full -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl p-6 duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]',
  left: 'gen-dialog-panel-left inset-y-0 left-0 h-full w-full',
};

interface DialogContentProps
  extends ComponentPropsWithRef<typeof DialogPrimitive.Content> {
  /**
   * `left` docks a full-height panel to the left edge; the caller sets its
   * width. It is for the phone-only menu drawer (`md:hidden`); everything else
   * is a centered dialog, because the right side is the docked panel only.
   * `check-modal-standard-usage` enforces it.
   */
  placement?: DialogPlacement;
  showCloseButton?: boolean;
  /**
   * Width preset. `window` is the fixed 1120×760 window of a content modal
   * (settings, connectors); it and `full` also fix the height so a body can own
   * the scroll.
   */
  size?: DialogSize;
}

const DialogSizeContext = createContext<DialogSize>('md');

const CLOSE_BUTTON_CLASS_NAME =
  "absolute right-4 top-4 rounded-md p-1 text-muted-foreground after:absolute after:-inset-2 after:content-[''] transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none";

function DialogContent({
  ref,
  className,
  children,
  placement = 'center',
  showCloseButton = true,
  size = 'md',
  ...props
}: DialogContentProps) {
  const windowDialog = use(WindowDialogContext);

  if (windowDialog) {
    return (
      <WindowDialogContent
        aria-labelledby={windowDialog.titleId}
        data-testid={(props as { 'data-testid'?: string })['data-testid']}
        dialog={windowDialog}
        onEscapeKeyDown={props.onEscapeKeyDown}
        size={size}
      >
        {children}
      </WindowDialogContent>
    );
  }

  return (
    <ModalDialogContent
      className={className}
      placement={placement}
      ref={ref}
      showCloseButton={showCloseButton}
      size={size}
      {...props}
    >
      {children}
    </ModalDialogContent>
  );
}

/** The ref of the top dialog: React calls it when the dialog comes on top. */
function focusDialog(section: HTMLElement | null): void {
  if (section && !section.contains(document.activeElement)) {
    section.focus({ preventScroll: true });
  }
}

/** A dialog shown in its window: a Back button, then the dialog's own parts. */
function WindowDialogContent({
  children,
  dialog,
  onEscapeKeyDown,
  size,
  ...props
}: HTMLAttributes<HTMLElement> & {
  'data-testid'?: string;
  dialog: { close: () => void; id: string };
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  size: DialogSize;
}) {
  const slot = use(DialogWindowContext);
  const top = use(TopWindowDialogContext);
  const escapeRef = useRef<(event: KeyboardEvent) => void>(null);
  escapeRef.current = (event) => {
    onEscapeKeyDown?.(event);
    if (!event.defaultPrevented) {
      dialog.close();
    }
  };
  const { id } = dialog;
  const show = slot?.show;
  const isOnTop = top.id === id;

  // use-effect-audit: ignore takes over the window while mounted
  useLayoutEffect(
    () => show?.(id, (event) => escapeRef.current?.(event)),
    [id, show],
  );

  if (!slot) {
    return null;
  }
  return createPortal(
    <section
      {...props}
      className={cn(
        'mx-auto w-full flex-col gap-4 p-5 outline-none sm:p-6',
        isOnTop ? 'flex' : 'hidden',
        size !== 'full' && size !== 'window' && DIALOG_SIZE_CLASSES[size],
      )}
      data-dialog-window=""
      hidden={!isOnTop}
      ref={isOnTop ? focusDialog : undefined}
      tabIndex={-1}
    >
      <Button
        className="-ml-2 self-start"
        icon={<ArrowLeft aria-hidden="true" className="size-4" />}
        label={top.backLabel}
        onClick={dialog.close}
        size={ButtonSize.SM}
        type="button"
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      />
      {children}
    </section>,
    slot.outlet,
  );
}

function ModalDialogContent({
  ref,
  className,
  children,
  placement = 'center',
  showCloseButton = true,
  size = 'md',
  ...props
}: DialogContentProps) {
  useModalContentGlobalSideEffectCleanup();
  const closeTopRef = useRef<((event: KeyboardEvent) => boolean) | null>(null);

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogSizeContext.Provider value={size}>
        <DialogPrimitive.Content
          ref={ref}
          aria-describedby={props['aria-describedby'] ?? undefined}
          className={cn(
            // The content stacks its header, body blocks, and footer with one gap,
            // so neither DialogHeader nor DialogFooter carries a margin.
            'fixed z-50 flex flex-col bg-elevated text-foreground shadow-dialog outline-none',
            DIALOG_PLACEMENT_CLASSES[placement],
            placement === 'center' && DIALOG_SIZE_CLASSES[size],
            className,
          )}
          {...props}
          onEscapeKeyDown={(event) => {
            props.onEscapeKeyDown?.(event);
            if (!event.defaultPrevented && closeTopRef.current?.(event)) {
              event.preventDefault();
            }
          }}
        >
          <CloseTopDialogContext value={closeTopRef}>
            {children}
          </CloseTopDialogContext>
          {showCloseButton ? (
            <DialogPrimitive.Close className={CLOSE_BUTTON_CLASS_NAME}>
              <X className="size-4" />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          ) : null}
        </DialogPrimitive.Content>
      </DialogSizeContext.Provider>
    </DialogPortal>
  );
}
DialogContent.displayName =
  DialogPrimitive.Content.displayName ?? 'DialogContent';

const DialogHeader = ({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex shrink-0 flex-col gap-1.5 text-center sm:text-left',
      className,
    )}
    {...props}
  />
);
DialogHeader.displayName = 'DialogHeader';

/**
 * The close control of a header that has other controls: the last one in their
 * row, so it shares their line, size and spacing. Pair it with
 * `showCloseButton={false}`. A title-only dialog keeps the corner button.
 */
function DialogHeaderClose({
  ariaLabel = 'Close',
  className,
}: {
  ariaLabel?: string;
  className?: string;
}) {
  // In a window, Back closes the dialog.
  if (use(WindowDialogContext)) {
    return null;
  }
  return (
    <DialogClose asChild>
      <Button
        ariaLabel={ariaLabel}
        className={cn('shrink-0', className)}
        icon={<X aria-hidden="true" className="size-4" />}
        size={ButtonSize.ICON}
        type="button"
        variant={ButtonVariant.GHOST}
        withWrapper={false}
      />
    </DialogClose>
  );
}

/**
 * Scrolling region between header and footer. The content constrains itself to
 * the viewport, so only the body scrolls and the header and footer stay put.
 * Pass `scrollable={false}` when the children own their scrolling.
 */
function DialogBody({
  className,
  scrollable = true,
  ...props
}: HTMLAttributes<HTMLDivElement> & { scrollable?: boolean }) {
  const sizePreset = use(DialogSizeContext);
  // In a window, its page area scrolls; a dialog's body never does on its own.
  const isScrollable =
    !use(WindowDialogContext) &&
    (scrollable || sizePreset === 'full' || sizePreset === 'window');

  return (
    <div
      className={cn(
        'min-h-0 flex-1',
        isScrollable && 'overflow-y-auto overscroll-contain',
        className,
      )}
      data-modal-scroll-region={isScrollable ? '' : undefined}
      {...props}
    />
  );
}
DialogBody.displayName = 'DialogBody';

const DialogFooter = ({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex shrink-0 flex-col-reverse gap-2 sm:flex-row sm:justify-end',
      className,
    )}
    {...props}
  />
);
DialogFooter.displayName = 'DialogFooter';

function DialogTitle({
  ref,
  className,
  ...props
}: ComponentPropsWithRef<typeof DialogPrimitive.Title>) {
  const windowDialog = use(WindowDialogContext);

  if (windowDialog) {
    const { asChild: _asChild, ...rest } = props;
    return (
      <h2
        className={cn('text-base font-semibold leading-none', className)}
        id={windowDialog.titleId}
        {...rest}
      />
    );
  }

  return (
    <DialogPrimitive.Title
      ref={ref}
      className={cn('text-base font-semibold leading-none', className)}
      {...props}
    />
  );
}
DialogTitle.displayName = DialogPrimitive.Title.displayName ?? 'DialogTitle';

function DialogDescription({
  ref,
  className,
  ...props
}: ComponentPropsWithRef<typeof DialogPrimitive.Description>) {
  const windowDialog = use(WindowDialogContext);

  if (windowDialog) {
    const { asChild: _asChild, ...rest } = props;
    return (
      <p className={cn('text-sm text-muted-foreground', className)} {...rest} />
    );
  }

  return (
    <DialogPrimitive.Description
      ref={ref}
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}
DialogDescription.displayName =
  DialogPrimitive.Description.displayName ?? 'DialogDescription';

export type { DialogContentProps, DialogPlacement, DialogSize };
export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogHeaderClose,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  DialogWindow,
  DialogWindowBridge,
};
