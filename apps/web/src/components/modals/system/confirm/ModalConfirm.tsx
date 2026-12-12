import { ButtonSize, ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import type { ModalConfirmProps } from '@genfeedai/props/modals/modal.props';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useModalAutoOpen } from '@/hooks/ui/use-modal-auto-open/use-modal-auto-open';

export default function ModalConfirm({
  children,
  label = 'Confirm',
  message = 'Are you sure?',
  confirmLabel = 'Yes',
  cancelLabel = 'Cancel',
  isError = false,

  onConfirm,
  onClose,
  isOpen,
  openKey,
}: ModalConfirmProps) {
  useModalAutoOpen(ModalEnum.CONFIRM, { isOpen, openKey });

  // Refs for callbacks to prevent re-renders
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [isConfirming, setIsConfirming] = useState(false);
  const isMountedRef = useRef(true);

  // use-effect-audit: ignore marks the modal unmounted for late async callbacks
  useEffect(() => {
    const mountedRef = isMountedRef;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Set once Cancel or Confirm owns the close, so a dismissal is settled once.
  const isSettledRef = useRef(false);

  const closeConfirmModal = useCallback(() => {
    isSettledRef.current = true;
    // If onClose is provided, let the parent handle closing
    // Otherwise, close the modal directly
    if (onCloseRef.current) {
      onCloseRef.current();
    } else {
      closeModal(ModalEnum.CONFIRM);
    }
  }, []);

  // Escape, the close button and an outside click close the dialog without
  // Cancel. Settle it like Cancel so a queued owner releases this
  // confirmation and the next one can open.
  const handleDismiss = useCallback(() => {
    if (!isSettledRef.current) {
      closeConfirmModal();
    }
  }, [closeConfirmModal]);

  const handleConfirm = useCallback(async () => {
    setIsConfirming(true);
    isSettledRef.current = true;

    try {
      // Call onConfirm first, then close
      // The parent (provider) will handle closing when onClose is provided
      await onConfirmRef.current();

      if (!onCloseRef.current) {
        closeModal(ModalEnum.CONFIRM);
      }
    } catch (error) {
      isSettledRef.current = false;
      throw error;
    } finally {
      if (isMountedRef.current) {
        setIsConfirming(false);
      }
    }
  }, []);

  return (
    <Modal
      id={ModalEnum.CONFIRM}
      title={label || undefined}
      accessibleTitle={label}
      onClose={handleDismiss}
    >
      {isError ? (
        <Alert variant="destructive">{message}</Alert>
      ) : (
        <p>{message}</p>
      )}

      {children}

      <ModalActions>
        <Button
          label={cancelLabel}
          variant={ButtonVariant.SECONDARY}
          size={ButtonSize.LG}
          className="mb-4 md:mb-0 w-32"
          onClick={closeConfirmModal}
        />

        <Button
          label={confirmLabel}
          variant={isError ? ButtonVariant.DESTRUCTIVE : ButtonVariant.DEFAULT}
          size={ButtonSize.LG}
          className="mb-4 md:mb-0 w-32"
          onClick={handleConfirm}
          isLoading={isConfirming}
          isDisabled={isConfirming}
        />
      </ModalActions>
    </Modal>
  );
}
