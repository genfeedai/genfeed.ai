'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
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
import type { MessagesSyncHealthModalProps } from '@/features/messages/props/messages-sync-health-modal.props';
import {
  describeSyncResult,
  SYNC_PLATFORM_LABELS,
} from './messages-page.helpers';

/**
 * Quiet modal displaying per-platform inbox sync outcomes and errors, keeping
 * sync diagnostics out of the reply prompt bar and conversation canvas.
 */
export default function MessagesSyncHealthModal({
  isOpen,
  isSyncing,
  onClose,
  onSync,
  syncError,
  syncEvents,
  syncNotice,
}: MessagesSyncHealthModalProps) {
  const translate = useTranslations('common.messages.syncHealth');

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{translate('title')}</DialogTitle>
          <DialogDescription>{translate('description')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-2">
          {syncEvents.length > 0 ? (
            syncEvents.map((event) => {
              const platformLabel =
                SYNC_PLATFORM_LABELS[event.platform] ?? event.platform;
              const surfaceLabel =
                event.conversationType === 'dm'
                  ? 'Direct messages'
                  : 'Comments';
              const isFailed = event.kind === 'sync-failed';
              const description = describeSyncResult(event);
              return (
                <div
                  className="flex items-start gap-2.5 rounded-md border border-border bg-card px-3 py-2.5"
                  key={`${event.platform}-${event.conversationType}-${event.kind}-${description}`}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-1.5 size-2 shrink-0 rounded-full',
                      isFailed ? 'bg-destructive' : 'bg-success',
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-foreground">
                      {platformLabel} · {surfaceLabel}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {description}
                    </p>
                  </div>
                </div>
              );
            })
          ) : (
            <>
              {syncError ? (
                <div className="flex items-start gap-2.5 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 size-2 shrink-0 rounded-full bg-destructive"
                  />
                  <p className="whitespace-pre-line text-xs leading-relaxed text-foreground">
                    {syncError}
                  </p>
                </div>
              ) : null}
              {syncNotice ? (
                <div className="flex items-start gap-2.5 rounded-md border border-border bg-card px-3 py-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 size-2 shrink-0 rounded-full bg-success"
                  />
                  <p className="whitespace-pre-line text-xs leading-relaxed text-muted-foreground">
                    {syncNotice}
                  </p>
                </div>
              ) : null}
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            isDisabled={isSyncing}
            isLoading={isSyncing}
            onClick={() => {
              onClose();
              onSync();
            }}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            {translate('syncNow')}
          </Button>
          <Button
            onClick={onClose}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          >
            {translate('done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
