'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import {
  closeModal,
  isModalOpen,
  openModal,
  subscribeModal,
} from '@genfeedai/helpers/ui/modal/modal.helper';
import type { ModalProps } from '@genfeedai/props/modals/modal.props';
import { Alert } from '@ui/primitives/alert';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * Dialog opened by id through the modal.helper store, so any surface can open
 * it with `openModal(id)`. Renders the shared Dialog primitives.
 */
export default function Modal({
  id,
  title,
  accessibleTitle,
  children,
  isFullScreen = false,
  showCloseButton = true,
  error,
  onClose,
  modalBoxClassName = '',
  size = 'lg',
  isBodyScrollable = true,
}: ModalProps) {
  const subscribe = useCallback(
    (listener: () => void) => subscribeModal(id, listener),
    [id],
  );
  const getSnapshot = useCallback(() => isModalOpen(id), [id]);
  const isOpen = useSyncExternalStore(subscribe, getSnapshot, () => false);

  // Use ref to avoid re-running callbacks when onClose changes
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const previousOpenRef = useRef(isOpen);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        openModal(id);
        return;
      }

      closeModal(id);
    },
    [id],
  );

  // use-effect-audit: ignore notifies the parent once the modal has closed
  useEffect(() => {
    const wasOpen = previousOpenRef.current;
    if (wasOpen && !isOpen) {
      onCloseRef.current?.();
    }
    previousOpenRef.current = isOpen;
  }, [isOpen]);

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={() => {
          returnFocusRef.current =
            document.activeElement instanceof HTMLElement &&
            document.activeElement !== document.body
              ? document.activeElement
              : null;
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef.current;
          returnFocusRef.current = null;
          if (!target?.isConnected) return;
          // Respect focus already moved to another surface by an action.
          const closingDialog = event.target;
          if (
            document.activeElement !== document.body &&
            closingDialog instanceof HTMLElement &&
            !closingDialog.contains(document.activeElement)
          )
            return;
          event.preventDefault();
          target.focus({ preventScroll: true });
        }}
        size={isFullScreen ? 'full' : size}
        className={cn(
          // Error dialogs keep the normal chrome; severity is carried by the
          // message row, not the dialog frame.
          modalBoxClassName,
        )}
        showCloseButton={showCloseButton}
      >
        {!title && !error && (
          <DialogHeader className="sr-only">
            <DialogTitle>{accessibleTitle ?? 'Dialog'}</DialogTitle>
          </DialogHeader>
        )}

        {(title || error) && (
          <DialogHeader>
            {title && <DialogTitle>{title}</DialogTitle>}

            {error && (
              <Alert variant="destructive" className="mt-4">
                {error}
              </Alert>
            )}
          </DialogHeader>
        )}

        <DialogBody
          className="flex flex-col gap-4"
          scrollable={isBodyScrollable}
        >
          {children}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
