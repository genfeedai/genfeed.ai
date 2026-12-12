'use client';

import { ButtonSize, ButtonVariant, CardEmptySize } from '@genfeedai/contracts';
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
import { EmptyState } from '@ui/primitives/empty-state';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type {
  ApiKeyCleanupDialogProps,
  ApiKeyStaleReason,
} from '@/features/settings/props/api-keys-content.props';
import { formatApiKeyTail, getApiKeyStaleReason } from './api-keys.util';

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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate('cleanup.title')}</DialogTitle>
          <DialogDescription>
            {translate('cleanup.description')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-2">
          {stale.length === 0 ? (
            <EmptyState
              description={translate('cleanup.nothing')}
              size={CardEmptySize.SM}
            />
          ) : null}
          {stale.map(
            ({
              apiKey,
              reason,
            }: {
              apiKey: ApiKey;
              reason: ApiKeyStaleReason;
            }) => (
              <Checkbox
                isChecked={pickedIds.includes(apiKey.id)}
                key={apiKey.id}
                label={
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">
                      {apiKey.label ?? translate('list.untitled')}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      <span className="font-mono">
                        {formatApiKeyTail(apiKey.keyLastFour)}
                      </span>
                      {' · '}
                      {describeReason(reason)}
                    </span>
                  </span>
                }
                onCheckedChange={() => toggle(apiKey.id)}
              />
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
