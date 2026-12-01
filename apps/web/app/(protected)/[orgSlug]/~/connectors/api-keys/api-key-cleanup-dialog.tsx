'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import type { ApiKey } from '@genfeedai/models/auth/api-key.model';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Label } from '@ui/primitives/label';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ApiKeyCleanupDialogProps } from '@/features/settings/props/api-keys-content.props';
import {
  type ApiKeyStaleReason,
  formatApiKeyTail,
  getApiKeyStaleReason,
} from './api-keys.util';

/**
 * Lists the keys nobody uses (expired, never used, idle for 30 days) so they
 * can be revoked together. The API revokes one key per call, so the page sends
 * one request per key. A revoked key leaves the list for good.
 */
export default function ApiKeyCleanupDialog({
  apiKeys,
  isRevoking,
  onClose,
  onRevoke,
}: ApiKeyCleanupDialogProps) {
  const translate = useTranslations('common.settings.apiKeys');
  const stale = apiKeys.flatMap((apiKey) => {
    const reason = getApiKeyStaleReason(apiKey);
    return reason ? [{ apiKey, reason }] : [];
  });
  const [pickedIds, setPickedIds] = useState<string[]>(
    stale.map((entry) => entry.apiKey.id),
  );

  const toggle = (id: string) =>
    setPickedIds((current) =>
      current.includes(id)
        ? current.filter((entry) => entry !== id)
        : [...current, id],
    );

  const describeReason = (reason: ApiKeyStaleReason) => {
    switch (reason.kind) {
      case 'expired':
        return translate('cleanup.expired', {
          date: formatShortDate(reason.expiresAt),
        });
      case 'neverUsed':
        return translate('cleanup.neverUsed', { days: reason.days });
      case 'idle':
        return translate('cleanup.idle', { days: reason.days });
    }
  };

  return (
    <Dialog onOpenChange={(open) => (open ? undefined : onClose())} open>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{translate('cleanup.title')}</DialogTitle>
          <DialogDescription>
            {translate('cleanup.description')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-2">
          {stale.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {translate('cleanup.nothing')}
            </p>
          ) : null}
          {stale.map(
            ({
              apiKey,
              reason,
            }: {
              apiKey: ApiKey;
              reason: ApiKeyStaleReason;
            }) => (
              <Label
                className="flex cursor-pointer items-center gap-3 rounded-md px-1 py-1.5 font-normal hover:bg-muted/40"
                key={apiKey.id}
              >
                <Checkbox
                  isChecked={pickedIds.includes(apiKey.id)}
                  onCheckedChange={() => toggle(apiKey.id)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {apiKey.label ?? translate('list.untitled')}
                  </span>
                  <span className="block truncate font-mono text-xs text-muted-foreground">
                    {formatApiKeyTail(apiKey.keyLastFour)}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {describeReason(reason)}
                </span>
              </Label>
            ),
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            label={translate('actions.cancel')}
            onClick={onClose}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          />
          <Button
            isDisabled={pickedIds.length === 0}
            isLoading={isRevoking}
            label={translate('cleanup.revoke', { count: pickedIds.length })}
            onClick={() => onRevoke(pickedIds)}
            size={ButtonSize.SM}
            variant={ButtonVariant.DESTRUCTIVE}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
