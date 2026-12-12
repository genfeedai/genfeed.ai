'use client';

import { ButtonVariant, CardEmptySize } from '@genfeedai/contracts';
import type { IAgentMemoryRevision } from '@genfeedai/contracts/interfaces';
import { formatDate } from '@helpers/formatting/date/date.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AgentMemoriesService } from '@services/automation/agent-memories.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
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
import { EmptyState } from '@ui/primitives/empty-state';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  EditMemoryDialogProps,
  MemoryRevisionPage,
  OlderRevisionPages,
} from '@/props/settings/org-memory.props';

const REVISION_PAGE_SIZE = 10;

const EMPTY_REVISIONS: IAgentMemoryRevision[] = [];

function memoryRevisionsQueryKey(memoryId: string) {
  return ['organization-memory-revisions', memoryId] as const;
}

function isConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'response' in error &&
    typeof error.response === 'object' &&
    error.response !== null &&
    'status' in error.response &&
    error.response.status === 409
  );
}

/**
 * Corrects a shared memory. Saving never overwrites: the API appends a revision
 * and keeps every earlier one, which this dialog lists underneath the form.
 */
export default function EditMemoryDialog({
  entry,
  onCorrected,
  onOpenChange,
}: EditMemoryDialogProps) {
  const translate = useTranslations('common.settings.memory');
  const queryClient = useQueryClient();
  const notificationsService = NotificationsService.getInstance();
  const getMemoriesService = useAuthedService(
    useCallback((token: string) => AgentMemoriesService.getInstance(token), []),
  );

  const [content, setContent] = useState('');
  const [reason, setReason] = useState('');
  // One key per opening, so a retry after a lost response returns the same revision.
  const [requestId, setRequestId] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const entryId = entry?.id;
  const entryContent = entry?.content ?? '';

  // The first page of history reads through React Query, so reopening a
  // memory paints its revisions at once and refreshes them in the background.
  const historyQuery = useAuthedQuery<AgentMemoriesService, MemoryRevisionPage>(
    {
      enabled: Boolean(entryId),
      queryFn: (service, signal) =>
        service.listRevisions(
          entryId ?? '',
          { limit: REVISION_PAGE_SIZE },
          signal,
        ),
      queryKey: memoryRevisionsQueryKey(entryId ?? ''),
      service: (token: string) => AgentMemoriesService.getInstance(token),
    },
  );
  const firstPage = historyQuery.data;
  // Pages fetched with "Load more" continue the first page they were read
  // after. A refreshed first page (a new revision shifts every boundary)
  // drops them, so no revision falls between the pages.
  const [olderPages, setOlderPages] = useState<OlderRevisionPages>({
    entryId,
    firstPage,
    items: [],
    nextCursor: null,
  });
  const [isLoadMoreError, setIsLoadMoreError] = useState(false);
  if (
    olderPages.entryId !== entryId ||
    (olderPages.firstPage !== firstPage && olderPages.items.length > 0)
  ) {
    setOlderPages({ entryId, firstPage, items: [], nextCursor: null });
    setIsLoadMoreError(false);
  }
  const hasOlderPages = olderPages.items.length > 0;
  const latestFirstPageRef = useRef(firstPage);
  // use-effect-audit: ignore keeps refs to the latest callbacks and values
  useEffect(() => {
    latestFirstPageRef.current = firstPage;
  }, [firstPage]);
  const revisions = firstPage
    ? [...firstPage.items, ...olderPages.items]
    : historyQuery.error
      ? EMPTY_REVISIONS
      : null;
  const nextCursor = hasOlderPages
    ? olderPages.nextCursor
    : (firstPage?.nextCursor ?? null);
  // A failed background refresh keeps the history on screen.
  const isHistoryError =
    isLoadMoreError || (Boolean(historyQuery.error) && !firstPage);

  const { error: historyError } = historyQuery;
  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (historyError) {
      logger.error('GET /agent/memories/:id/revisions failed', historyError);
    }
  }, [historyError]);

  // Each opening, and each new body of the same memory, starts a fresh draft.
  const seedKey = entryId ? JSON.stringify([entryId, entryContent]) : null;
  const [seededKey, setSeededKey] = useState<string | null>(null);
  if (seedKey !== seededKey) {
    setSeededKey(seedKey);
    if (seedKey !== null) {
      setContent(entryContent);
      setReason('');
      setRequestId(crypto.randomUUID());
    }
  }

  const loadMore = useCallback(async () => {
    if (!entryId || !nextCursor) {
      return;
    }
    const chainFirstPage = firstPage;
    const chainLength = olderPages.items.length;
    try {
      const service = await getMemoriesService();
      const page = await service.listRevisions(entryId, {
        cursor: nextCursor,
        limit: REVISION_PAGE_SIZE,
      });
      // A page read for a chain the first page has since replaced is dropped.
      setOlderPages((current) =>
        current.entryId === entryId &&
        current.items.length === chainLength &&
        chainFirstPage === latestFirstPageRef.current
          ? {
              entryId,
              firstPage: chainFirstPage,
              items: [...current.items, ...page.items],
              nextCursor: page.nextCursor,
            }
          : current,
      );
    } catch (error) {
      logger.error('GET /agent/memories/:id/revisions failed', error);
      setIsLoadMoreError(true);
    }
  }, [entryId, firstPage, getMemoriesService, nextCursor, olderPages.items]);

  const canSave =
    Boolean(entry?.currentRevisionId) &&
    content.trim().length > 0 &&
    content.trim() !== entryContent.trim() &&
    reason.trim().length > 0 &&
    !isSaving;

  const handleSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!entry?.currentRevisionId || !canSave) {
        return;
      }
      setIsSaving(true);
      try {
        const service = await getMemoriesService();
        await service.correct(entry.id, {
          content,
          expectedRevisionId: entry.currentRevisionId,
          reason,
          requestId,
        });
        void queryClient.invalidateQueries({
          queryKey: memoryRevisionsQueryKey(entry.id),
        });
        notificationsService.success(translate('notifications.corrected'));
        onOpenChange(false);
        await onCorrected();
      } catch (error) {
        logger.error('POST /agent/memories/:id/revisions failed', error);
        notificationsService.error(
          isConflict(error)
            ? translate('error.conflict')
            : translate('error.correct'),
        );
        if (isConflict(error)) {
          void queryClient.invalidateQueries({
            queryKey: memoryRevisionsQueryKey(entry.id),
          });
          onOpenChange(false);
          await onCorrected();
        }
      } finally {
        setIsSaving(false);
      }
    },
    [
      canSave,
      content,
      entry,
      getMemoriesService,
      notificationsService,
      onCorrected,
      onOpenChange,
      queryClient,
      reason,
      requestId,
      translate,
    ],
  );

  return (
    <Dialog open={entry !== null} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)]" size="lg">
        <DialogHeader>
          <DialogTitle>{translate('edit.title')}</DialogTitle>
          <DialogDescription>{translate('edit.description')}</DialogDescription>
        </DialogHeader>

        <Form
          className="min-h-0 flex-1"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <DialogBody className="flex flex-col gap-4">
            <Field label={translate('edit.contentLabel')}>
              <Textarea
                isDisabled={isSaving}
                maxLength={20000}
                onChange={(event) => setContent(event.target.value)}
                rows={6}
                value={content}
              />
            </Field>
            <Field label={translate('edit.reasonLabel')}>
              <Input
                isDisabled={isSaving}
                maxLength={2000}
                onChange={(event) => setReason(event.target.value)}
                placeholder={translate('edit.reasonPlaceholder')}
                value={reason}
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button
              isDisabled={isSaving}
              label={translate('edit.cancel')}
              onClick={() => onOpenChange(false)}
              variant={ButtonVariant.SECONDARY}
            />
            <Button
              isDisabled={!canSave}
              isLoading={isSaving}
              label={translate('edit.save')}
              type="submit"
              variant={ButtonVariant.DEFAULT}
            />
          </DialogFooter>
        </Form>

        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">
            {translate('edit.historyTitle')}
          </h3>
          {isHistoryError ? (
            <Alert variant="destructive">
              <AlertDescription>
                {translate('edit.historyLoadFailed')}
              </AlertDescription>
            </Alert>
          ) : null}
          {revisions !== null && revisions.length === 0 && !isHistoryError ? (
            <EmptyState
              description={translate('edit.historyEmpty')}
              size={CardEmptySize.SM}
            />
          ) : null}
          <ol className="flex flex-col gap-3">
            {(revisions ?? []).map((revision) => (
              <li
                className="flex flex-col gap-1 border-b border-border pb-3 last:border-b-0"
                key={revision.id}
              >
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="secondary">
                    {translate(`edit.kind.${revision.kind}`)}
                  </Badge>
                  <span>
                    {translate('edit.revisionLine', {
                      revision: revision.revision,
                    })}
                  </span>
                  <span>{formatDate(revision.createdAt)}</span>
                  {revision.isCurrent ? (
                    <Badge variant="success">
                      {translate('edit.currentBadge')}
                    </Badge>
                  ) : null}
                </span>
                {revision.reason ? (
                  <p className="text-xs text-muted-foreground">
                    {revision.reason}
                  </p>
                ) : null}
                <p className="whitespace-pre-wrap text-sm">
                  {revision.content}
                </p>
              </li>
            ))}
          </ol>
          {nextCursor ? (
            <Button
              label={translate('edit.loadMore')}
              onClick={() => void loadMore()}
              variant={ButtonVariant.SECONDARY}
            />
          ) : null}
        </section>
      </DialogContent>
    </Dialog>
  );
}
