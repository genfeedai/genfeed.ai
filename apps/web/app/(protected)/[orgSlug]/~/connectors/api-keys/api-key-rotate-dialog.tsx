'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { Alert } from '@ui/primitives/alert';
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
import type { ApiKeyRotateDialogProps } from '@/features/settings/props/api-keys-content.props';
import { getApiKeyStatus } from './api-keys.util';

/**
 * Rotating issues a replacement with the same name, permissions and expiry and
 * revokes the old key at once (`POST /api-keys/:id/rotate`). A key that has
 * already expired would come back expired, so the dialog offers no rotation.
 */
export default function ApiKeyRotateDialog({
  apiKey,
  isRotating,
  onCancel,
  onConfirm,
}: ApiKeyRotateDialogProps) {
  const translate = useTranslations('common.settings.apiKeys');
  const isExpired = getApiKeyStatus(apiKey) === 'expired';
  const label = apiKey.label ?? translate('list.untitled');

  return (
    <Dialog onOpenChange={(open) => (open ? undefined : onCancel())} open>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{translate('rotate.title', { label })}</DialogTitle>
          <DialogDescription>
            {apiKey.keyLastFour
              ? translate('rotate.description', {
                  lastFour: apiKey.keyLastFour,
                })
              : translate('rotate.descriptionNoTail')}
          </DialogDescription>
        </DialogHeader>
        {isExpired ? (
          <DialogBody>
            <Alert variant="warning">
              {translate('rotate.expired', {
                date: formatShortDate(apiKey.expiresAt),
              })}
            </Alert>
          </DialogBody>
        ) : null}
        <DialogFooter>
          <Button
            label={translate('actions.cancel')}
            onClick={onCancel}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          />
          <Button
            isDisabled={isExpired}
            isLoading={isRotating}
            label={translate('rotate.confirm')}
            onClick={onConfirm}
            size={ButtonSize.SM}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
