'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
} from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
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
import { MetaLine } from '@ui/typography/meta-line';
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
                <Card
                  className="flex flex-row items-start"
                  gap={CardGap.SM}
                  key={`${event.platform}-${event.conversationType}-${event.kind}-${description}`}
                  padding={CardPadding.SM}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-1.5 size-2 shrink-0 rounded-full',
                      isFailed ? 'bg-destructive' : 'bg-success',
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <MetaLine
                      className="font-semibold text-foreground"
                      items={[platformLabel, surfaceLabel]}
                      size="xs"
                    />
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {description}
                    </p>
                  </div>
                </Card>
              );
            })
          ) : (
            <>
              {syncError ? (
                <Alert size="sm" variant="destructive">
                  <span className="whitespace-pre-line">{syncError}</span>
                </Alert>
              ) : null}
              {syncNotice ? (
                <Alert size="sm" variant="success">
                  <span className="whitespace-pre-line">{syncNotice}</span>
                </Alert>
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
