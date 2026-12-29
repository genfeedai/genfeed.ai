'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { findUnsavedChanges } from '@/features/settings/components/UnsavedChanges';

/** Runs `leave` at once, or after the person agrees to lose what is open. */
export function useLeaveConfirmation(): (leave: () => void) => void {
  const translate = useTranslations('common.settings.leave');
  const { openConfirm } = useConfirmModal();

  return useCallback(
    (leave: () => void) => {
      const kind = findUnsavedChanges();
      if (!kind) {
        leave();
        return;
      }
      const messages = kind === 'live' ? 'live.' : '';
      openConfirm({
        cancelLabel: translate(`${messages}stay`),
        confirmLabel: translate(`${messages}discard`),
        isError: true,
        label: translate(`${messages}title`),
        message: translate(`${messages}message`),
        onConfirm: leave,
      });
    },
    [openConfirm, translate],
  );
}
