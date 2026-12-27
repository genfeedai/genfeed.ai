'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { hasUnsavedChanges } from '@/features/settings/components/UnsavedChanges';

/** Runs `leave` at once, or after the person agrees to lose unsaved edits. */
export function useLeaveConfirmation(): (leave: () => void) => void {
  const translate = useTranslations('common.settings.leave');
  const { openConfirm } = useConfirmModal();

  return useCallback(
    (leave: () => void) => {
      if (!hasUnsavedChanges()) {
        leave();
        return;
      }
      openConfirm({
        cancelLabel: translate('stay'),
        confirmLabel: translate('discard'),
        isError: true,
        label: translate('title'),
        message: translate('message'),
        onConfirm: leave,
      });
    },
    [openConfirm, translate],
  );
}
