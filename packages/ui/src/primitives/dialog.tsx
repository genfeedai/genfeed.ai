'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Slot } from '@radix-ui/react-slot';
import { X } from 'lucide-react';
import {
  type ComponentProps,
  type ComponentPropsWithRef,
  createContext,
  type HTMLAttributes,
  type ReactNode,
  use,
  useId,
  useState,
} from 'react';
import { useModalContentGlobalSideEffectCleanup } from '../utils/modal-global-side-effects';
import { Button } from './button';

/**
 * Inside a modal that shows pages (the Settings modal), a dialog opened by
 * a page must not stack a second modal on top. Under this provider every
 * dialog renders in place, as a section of the page: same header, body and
 * footer, no portal, overlay or focus trap. The page shows it instead of its
 * own content while it is open. `isInline={false}` exempts a subtree whose
 * dialog has to stay a real modal over the page (Facebook Live).
 */
const DialogInlineContext = createContext(false);

/** The open inline dialog: how its parts close it and name it. */
const InlineDialogContext = createContext<{
  close: () => void;
  titleId: string;
} | null>(null);

/**
 * The inline dialogs open inside a modal, each with its close handler. Escape
 * in the modal closes the last one on the page, and the modal itself only once
 * none is open.
 */
const OpenInlineDialogsContext = createContext<Map<
  HTMLElement,
  () => void
> | null>(null);

function DialogInlineProvider({
  children,
  isInline = true,
}: {
  children: ReactNode;
  isInline?: boolean;
}) {
  return (
    <DialogInlineContext value={isInline}>
      {/* A modal inside the exemption closes itself, never an enclosing inline dialog. */}
      {isInline ? (
        children
      ) : (
        <InlineDialogContext value={null}>{children}</InlineDialogContext>
      )}
    </DialogInlineContext>
  );
}

function Dialog(props: ComponentProps<typeof DialogPrimitive.Root>) {
  const isInline = use(DialogInlineContext);
  const titleId = useId();

  if (!isInline) {
    return <DialogPrimitive.Root {...props} />;
  }
  if (!props.open) {
    return null;
  }
  return (
    <InlineDialogContext
      value={{ close: () => props.onOpenChange?.(false), titleId }}
    >
      {props.children}
    </InlineDialogContext>
  );
}

const DialogTrigger: typeof DialogPrimitive.Trigger = DialogPrimitive.Trigger;

const DialogPortal: typeof DialogPrimitive.Portal = DialogPrimitive.Portal;

function DialogClose(
  props: ComponentPropsWithRef<typeof DialogPrimitive.Close>,
) {
  const inline = use(InlineDialogContext);

  if (!inline) {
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
          inline.close();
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

/** The default close control; each path places it in its top-right corner. */
const CLOSE_BUTTON_CLASS_NAME =
  "absolute right-0 top-0 rounded-md p-1 text-muted-foreground after:absolute after:-inset-2 after:content-[''] transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none";

function DialogContent({
  ref,
  className,
  children,
  placement = 'center',
  showCloseButton = true,
  size = 'md',
  ...props
}: DialogContentProps) {
  const inline = use(InlineDialogContext);

  if (inline) {
    return (
      <InlineDialogContent
        aria-labelledby={inline.titleId}
        className={className}
        data-testid={(props as { 'data-testid'?: string })['data-testid']}
        onClose={inline.close}
      >
        {children}
        {showCloseButton ? (
          <button
            className={CLOSE_BUTTON_CLASS_NAME}
            onClick={inline.close}
            type="button"
          >
            <CloseButtonLabel />
          </button>
        ) : null}
      </InlineDialogContent>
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

/** The icon and screen-reader name both close buttons show. */
function CloseButtonLabel() {
  return (
    <>
      <X className="size-4" />
      <span className="sr-only">Close</span>
    </>
  );
}

function InlineDialogContent({
  children,
  onClose,
  ...props
}: HTMLAttributes<HTMLElement> & {
  'data-testid'?: string;
  onClose: () => void;
}) {
  const openDialogs = use(OpenInlineDialogsContext);

  return (
    <section
      {...props}
      ref={(element) => {
        if (!element || !openDialogs) return;
        openDialogs.set(element, onClose);
        return () => {
          openDialogs.delete(element);
        };
      }}
      className="relative flex flex-col gap-4"
      data-dialog-inline=""
    >
      {children}
    </section>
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
  const [inlineDialogs] = useState(() => new Map<HTMLElement, () => void>());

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
            // A dialog opened from another one comes later in the document.
            const last = [...inlineDialogs.keys()]
              .sort((a, b) =>
                a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
                  ? -1
                  : 1,
              )
              .at(-1);
            if (last && !event.defaultPrevented) {
              event.preventDefault();
              inlineDialogs.get(last)?.();
            }
          }}
        >
          <OpenInlineDialogsContext value={inlineDialogs}>
            {children}
          </OpenInlineDialogsContext>
          {showCloseButton ? (
            <DialogPrimitive.Close
              className={cn(CLOSE_BUTTON_CLASS_NAME, 'right-4 top-4')}
            >
              <CloseButtonLabel />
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
  // In place, the page scrolls; a dialog's body never scrolls on its own.
  const isScrollable =
    !use(InlineDialogContext) &&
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
  const inline = use(InlineDialogContext);

  if (inline) {
    const { asChild: _asChild, ...rest } = props;
    return (
      <h2
        className={cn('text-base font-semibold leading-none', className)}
        id={inline.titleId}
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
  const inline = use(InlineDialogContext);

  if (inline) {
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
  DialogInlineProvider,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
