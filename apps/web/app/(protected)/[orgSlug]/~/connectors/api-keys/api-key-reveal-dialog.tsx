'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { ClipboardService } from '@services/core/clipboard.service';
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
import { Clipboard } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ApiKeyRevealDialogProps } from '@/features/settings/props/api-keys-content.props';

/**
 * The only place the full key appears: right after it is created or rotated.
 * Everywhere else the list shows its last 4 characters.
 */
export default function ApiKeyRevealDialog({
  label,
  onClose,
  secret,
  title,
}: ApiKeyRevealDialogProps) {
  const translate = useTranslations('common.settings.apiKeys');

  const handleCopy = async () => {
    await ClipboardService.getInstance().copyToClipboard(secret, {
      errorMessage: translate('errors.copy'),
      successMessage: translate('success.copied'),
    });
  };

  return (
    <Dialog onOpenChange={(open) => (open ? undefined : onClose())} open>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{label}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <code
              className="min-w-0 flex-1 select-all break-all rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs"
              data-testid="api-key-secret"
            >
              {secret}
            </code>
            <Button
              icon={<Clipboard className="size-4" />}
              label={translate('actions.copy')}
              onClick={handleCopy}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            />
          </div>
          <Alert variant="warning">{translate('reveal.notice')}</Alert>
        </DialogBody>
        <DialogFooter>
          <Button
            label={translate('actions.done')}
            onClick={onClose}
            size={ButtonSize.SM}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
