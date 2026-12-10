'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { useTranslations } from 'next-intl';
import type { ApiKeyRevokeDialogProps } from '@/features/settings/props/api-keys-content.props';

/**
 * Revoking a key is final: it stops working at once. Inside the Connectors
 * modal this shows in place of the key, never over the modal.
 */
export default function ApiKeyRevokeDialog({
  apiKey,
  isRevoking,
  onCancel,
  onConfirm,
}: ApiKeyRevokeDialogProps) {
  const translate = useTranslations('common.settings.apiKeys');
  const label = apiKey.label ?? translate('list.untitled');

  return (
    <Dialog onOpenChange={(open) => (open ? undefined : onCancel())} open>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{translate('revoke.title', { label })}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <DialogDescription>{translate('revoke.message')}</DialogDescription>
        </DialogBody>
        <DialogFooter>
          <Button
            label={translate('actions.cancel')}
            onClick={onCancel}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          />
          <Button
            isLoading={isRevoking}
            label={translate('actions.revoke')}
            onClick={onConfirm}
            size={ButtonSize.SM}
            variant={ButtonVariant.DESTRUCTIVE}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
