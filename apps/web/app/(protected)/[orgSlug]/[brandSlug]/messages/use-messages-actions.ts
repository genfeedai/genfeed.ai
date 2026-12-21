import { SocialConversationType } from '@genfeedai/contracts';
import type {
  SocialConversationStatus,
  SocialInboxReference,
  SocialInboxSyncRealtimeEvent,
} from '@genfeedai/contracts/interfaces';
import type { SocialMessageModel } from '@genfeedai/models/social/social-message.model';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UseMessagesActionsParams } from '@/features/messages/props/messages-actions.props';
import {
  getMessagesErrorMessage,
  getMessagesSyncFeedback,
  getMessagesSyncResultFeedback,
  type MessagesBusyAction,
  type MessagesSyncJob,
  STATUS_LABELS,
  settleMessagesSyncJobs,
} from './messages-page.helpers';
import {
  createMessagesIdempotencyKey,
  createSocialConversationReference,
  createSocialMessageReference,
  getSocialInboxReferenceKey,
  type MessagesActionKind,
  toggleSocialInboxReference,
} from './messages-surface.helpers';
import { captureMessagesSurfaceEvent } from './messages-surface-telemetry';

export type { UseMessagesActionsParams } from '@/features/messages/props/messages-actions.props';

export function useMessagesActions({
  canAttachReferences,
  canWrite,
  conversationType,
  getMessagesService,
  isRealtimeConnected,
  loadConversations,
  markAllReadFilter,
  onInboxReadStateChange,
  onLoadError,
  refreshSelectedThread,
  selectedConversation,
  selectedId,
  syncCredentials,
}: UseMessagesActionsParams) {
  const translate = useTranslations('common.messages.actions');
  const suggestionAbortRef = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState('');
  const [references, setReferences] = useState<SocialInboxReference[]>([]);
  const [busyAction, setBusyAction] = useState<MessagesBusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncEvents, setSyncEvents] = useState<SocialInboxSyncRealtimeEvent[]>(
    [],
  );
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const actionInFlightRef = useRef<string | null>(null);
  // End-of-job results for the Sync click in flight; null when none is awaited,
  // so another tab's or a scheduled sync never rewrites this screen's notice.
  const syncResultsRef = useRef<SocialInboxSyncRealtimeEvent[] | null>(null);
  const draftRevisionRef = useRef(1);
  const pendingIdempotencyKeysRef = useRef(new Map<string, string>());

  useResetOnChange([selectedId], () => {
    setNotice(null);
    setReferences((current) =>
      current.filter((reference) => reference.conversationId === selectedId),
    );
  });

  useResetOnChange([canAttachReferences], () => {
    if (!canAttachReferences) {
      setReferences([]);
    }
  });

  // use-effect-audit: ignore abortable work
  useEffect(() => {
    if (!canWrite || !selectedId) {
      suggestionAbortRef.current = null;
      return;
    }
    const controller = new AbortController();
    suggestionAbortRef.current = controller;
    return () => controller.abort();
  }, [canWrite, selectedId]);

  const handleSuggestedReply = useCallback(async () => {
    const controller = suggestionAbortRef.current;
    if (
      !canWrite ||
      !selectedId ||
      !controller ||
      controller.signal.aborted ||
      actionInFlightRef.current
    )
      return;
    const actionKey = `suggested-reply:${selectedId}`;
    const revision = draftRevisionRef.current;
    actionInFlightRef.current = actionKey;
    setBusyAction('suggested-reply');
    setError(null);
    try {
      const service = await getMessagesService();
      if (controller.signal.aborted) return;
      const result = await service.suggestedReply(
        selectedId,
        controller.signal,
      );
      if (!controller.signal.aborted && draftRevisionRef.current === revision) {
        draftRevisionRef.current += 1;
        pendingIdempotencyKeysRef.current.clear();
        setDraft(result.draft);
        if (result.notice) setNotice(result.notice);
      }
    } catch (error) {
      if (!controller.signal.aborted)
        setError(getJsonApiErrorMessage(error, translate('draftReplyError')));
    } finally {
      if (actionInFlightRef.current === actionKey) {
        actionInFlightRef.current = null;
        setBusyAction(null);
      }
    }
  }, [canWrite, getMessagesService, selectedId, translate]);

  const refreshAfterAction = useCallback(async () => {
    try {
      await refreshSelectedThread();
    } catch {
      setNotice(
        (current) =>
          `${current ?? 'Action completed.'} Realtime refresh will reconcile the inbox.`,
      );
      captureMessagesSurfaceEvent({
        action: 'realtime-refresh',
        outcome: 'failed',
      });
    }
  }, [refreshSelectedThread]);

  const handleDraftChange = useCallback((value: string) => {
    draftRevisionRef.current += 1;
    pendingIdempotencyKeysRef.current.clear();
    setDraft(value);
  }, []);

  const handleAction = useCallback(
    async (action: 'draft' | 'dm' | 'reply') => {
      if (!canWrite || !selectedId || !draft.trim()) {
        return;
      }

      const actionKey = `${action}:${selectedId}`;
      if (actionInFlightRef.current) {
        captureMessagesSurfaceEvent({
          action,
          outcome: 'blocked',
        });
        return;
      }
      actionInFlightRef.current = actionKey;

      setBusyAction(action);
      setError(null);
      onLoadError?.(null);
      setNotice(null);
      captureMessagesSurfaceEvent({ action, outcome: 'started' });

      try {
        const service = await getMessagesService();
        const idempotencyCacheKey = `${selectedId}:${action}:${draftRevisionRef.current}`;
        const idempotencyKey =
          pendingIdempotencyKeysRef.current.get(idempotencyCacheKey) ??
          createMessagesIdempotencyKey(selectedId, action);
        pendingIdempotencyKeysRef.current.set(
          idempotencyCacheKey,
          idempotencyKey,
        );
        const input = { idempotencyKey, text: draft.trim() };

        if (action === 'draft') {
          await service.createDraft(selectedId, {
            ...input,
            messageType: 'reply',
          });
          setNotice('Draft saved for review.');
        } else if (action === 'reply') {
          await service.postReply(selectedId, input);
          onInboxReadStateChange?.();
          setNotice('Reply posted.');
        } else {
          await service.sendDm(selectedId, input);
          onInboxReadStateChange?.();
          setNotice('DM sent.');
        }

        setDraft('');
        draftRevisionRef.current += 1;
        pendingIdempotencyKeysRef.current.delete(idempotencyCacheKey);
        await refreshAfterAction();
        captureMessagesSurfaceEvent({ action, outcome: 'succeeded' });
      } catch (err: unknown) {
        setError(getMessagesErrorMessage(err));
        captureMessagesSurfaceEvent({ action, outcome: 'failed' });
      } finally {
        if (actionInFlightRef.current === actionKey) {
          actionInFlightRef.current = null;
        }
        setBusyAction(null);
      }
    },
    [
      canWrite,
      draft,
      getMessagesService,
      onInboxReadStateChange,
      onLoadError,
      refreshAfterAction,
      selectedId,
    ],
  );

  const handleStatusChange = useCallback(
    async (nextStatus: SocialConversationStatus) => {
      if (!canWrite || !selectedId) {
        return;
      }

      const action: MessagesActionKind = 'status';
      const actionKey = `${action}:${selectedId}`;
      if (actionInFlightRef.current) {
        captureMessagesSurfaceEvent({ action, outcome: 'blocked' });
        return;
      }
      actionInFlightRef.current = actionKey;

      setBusyAction('status');
      setError(null);
      onLoadError?.(null);
      setNotice(null);
      captureMessagesSurfaceEvent({ action, outcome: 'started' });

      try {
        const service = await getMessagesService();
        await service.updateStatus(selectedId, nextStatus);
        if (nextStatus === 'resolved' || nextStatus === 'archived') {
          onInboxReadStateChange?.();
        }
        setNotice(
          `Conversation marked ${STATUS_LABELS[nextStatus] ?? nextStatus}.`,
        );
        // Refreshes the open conversation too, so it shows its new status
        // even when the current filter no longer lists it.
        await refreshAfterAction();
        captureMessagesSurfaceEvent({ action, outcome: 'succeeded' });
      } catch (err: unknown) {
        setError(getMessagesErrorMessage(err));
        captureMessagesSurfaceEvent({ action, outcome: 'failed' });
      } finally {
        if (actionInFlightRef.current === actionKey) {
          actionInFlightRef.current = null;
        }
        setBusyAction(null);
      }
    },
    [
      canWrite,
      getMessagesService,
      onInboxReadStateChange,
      onLoadError,
      refreshAfterAction,
      selectedId,
    ],
  );

  const handleMarkAllRead = useCallback(async () => {
    if (!canWrite || actionInFlightRef.current) {
      return;
    }
    const actionKey = 'mark-all-read';
    actionInFlightRef.current = actionKey;
    setBusyAction('mark-all-read');
    setError(null);
    onLoadError?.(null);

    try {
      const service = await getMessagesService();
      await service.markAllRead(markAllReadFilter ?? {});
      onInboxReadStateChange?.();
      await loadConversations();
    } catch (err: unknown) {
      setError(getMessagesErrorMessage(err));
    } finally {
      if (actionInFlightRef.current === actionKey) {
        actionInFlightRef.current = null;
      }
      setBusyAction(null);
    }
  }, [
    canWrite,
    getMessagesService,
    loadConversations,
    markAllReadFilter,
    onInboxReadStateChange,
    onLoadError,
  ]);

  const handleSync = useCallback(async () => {
    const action: MessagesActionKind = 'sync';
    if (!canWrite || actionInFlightRef.current) {
      captureMessagesSurfaceEvent({ action, outcome: 'blocked' });
      return;
    }
    actionInFlightRef.current = action;
    setBusyAction('sync');
    syncResultsRef.current = [];
    setSyncEvents([]);
    setSyncError(null);
    setSyncNotice(null);
    onLoadError?.(null);
    captureMessagesSurfaceEvent({ action, outcome: 'started' });

    try {
      const service = await getMessagesService();
      const isDirectMessage = conversationType === SocialConversationType.DM;
      const jobs = syncCredentials.flatMap((credential): MessagesSyncJob[] => {
        const commentJobs: MessagesSyncJob[] = [];
        const directMessageJobs: MessagesSyncJob[] = [];
        switch (String(credential.platform).toLowerCase()) {
          case 'youtube':
            commentJobs.push({
              platform: 'YouTube',
              run: () => service.syncYoutube(25, credential.id),
            });
            break;
          case 'facebook':
            commentJobs.push({
              platform: 'Facebook',
              run: () => service.syncFacebook(25, credential.id),
            });
            break;
          case 'threads':
            commentJobs.push({
              platform: 'Threads',
              run: () => service.syncThreads(25, credential.id),
            });
            break;
          case 'instagram':
            commentJobs.push({
              platform: 'Instagram',
              run: () => service.syncInstagram(25, credential.id),
            });
            directMessageJobs.push({
              platform: 'Instagram',
              run: () => service.syncInstagramDms(25, credential.id),
            });
            break;
          case 'twitter':
            commentJobs.push({
              platform: 'X',
              run: () => service.syncX(25, credential.id),
            });
            directMessageJobs.push({
              platform: 'X',
              run: () => service.syncXDms(25, credential.id),
            });
            break;
          case 'linkedin':
            commentJobs.push({
              platform: 'LinkedIn',
              run: () => service.syncLinkedIn(25, credential.id),
            });
            directMessageJobs.push({
              platform: 'LinkedIn',
              run: () => service.syncLinkedInDms(25, credential.id),
            });
            break;
        }
        return isDirectMessage
          ? directMessageJobs
          : conversationType === SocialConversationType.COMMENT
            ? commentJobs
            : [...commentJobs, ...directMessageJobs];
      });
      if (jobs.length === 0) {
        setSyncNotice(
          'No connected accounts support syncing this conversation type.',
        );
        return;
      }
      const outcome = await settleMessagesSyncJobs(jobs);
      // The jobs are only queued here. While realtime is connected, each
      // finished job refreshes the inbox; reloading now would fetch the same
      // rows twice. Without realtime this reload is the only one.
      if (!isRealtimeConnected) {
        await loadConversations();
      }
      const feedback = getMessagesSyncFeedback({
        failedPlatforms: outcome.failedPlatforms,
        hasSuccess: outcome.hasSuccess,
        scope: isDirectMessage
          ? 'dms'
          : conversationType === SocialConversationType.COMMENT
            ? 'comments'
            : 'all',
      });
      // A job can end before the queue calls settle; its result is the
      // better message, so the "started" notice must not overwrite it.
      if (!syncResultsRef.current?.length) {
        setSyncError(feedback.error);
        setSyncNotice(feedback.notice);
      }
      captureMessagesSurfaceEvent({
        action,
        outcome: outcome.hasSuccess ? 'succeeded' : 'failed',
      });
    } catch (err: unknown) {
      setSyncError(getMessagesErrorMessage(err));
      captureMessagesSurfaceEvent({ action, outcome: 'failed' });
    } finally {
      if (actionInFlightRef.current === action) {
        actionInFlightRef.current = null;
      }
      setBusyAction(null);
    }
  }, [
    canWrite,
    conversationType,
    getMessagesService,
    isRealtimeConnected,
    loadConversations,
    onLoadError,
    syncCredentials,
  ]);

  const handleSyncResult = useCallback(
    (event: SocialInboxSyncRealtimeEvent) => {
      if (!syncResultsRef.current) {
        return;
      }
      const next = [...syncResultsRef.current, event];
      syncResultsRef.current = next;
      setSyncEvents(next);
      const feedback = getMessagesSyncResultFeedback(next);
      setSyncError(feedback.error);
      setSyncNotice(feedback.notice);
    },
    [],
  );

  const handleApproveDraft = useCallback(
    async (messageId: string) => {
      if (!canWrite || !selectedId) {
        return;
      }

      const action: MessagesActionKind = 'approve';
      const actionKey = `${action}:${messageId}`;
      if (actionInFlightRef.current) {
        captureMessagesSurfaceEvent({ action, outcome: 'blocked' });
        return;
      }
      actionInFlightRef.current = actionKey;

      setBusyAction(`approve:${messageId}`);
      setError(null);
      onLoadError?.(null);
      setNotice(null);
      captureMessagesSurfaceEvent({ action, outcome: 'started' });

      try {
        const service = await getMessagesService();
        await service.approveDraft(selectedId, messageId);
        onInboxReadStateChange?.();
        setNotice('Draft approved and published.');
        await refreshAfterAction();
        captureMessagesSurfaceEvent({ action, outcome: 'succeeded' });
      } catch (err: unknown) {
        setError(getMessagesErrorMessage(err));
        captureMessagesSurfaceEvent({ action, outcome: 'failed' });
      } finally {
        if (actionInFlightRef.current === actionKey) {
          actionInFlightRef.current = null;
        }
        setBusyAction(null);
      }
    },
    [
      canWrite,
      getMessagesService,
      onInboxReadStateChange,
      onLoadError,
      refreshAfterAction,
      selectedId,
    ],
  );

  const handleRejectDraft = useCallback(
    async (messageId: string) => {
      if (!canWrite || !selectedId) {
        return;
      }

      const action: MessagesActionKind = 'reject';
      const actionKey = `${action}:${messageId}`;
      if (actionInFlightRef.current) {
        captureMessagesSurfaceEvent({ action, outcome: 'blocked' });
        return;
      }
      actionInFlightRef.current = actionKey;

      setBusyAction(`reject:${messageId}`);
      setError(null);
      onLoadError?.(null);
      setNotice(null);
      captureMessagesSurfaceEvent({ action, outcome: 'started' });

      try {
        const service = await getMessagesService();
        await service.rejectDraft(selectedId, messageId);
        setNotice('Draft rejected.');
        await refreshAfterAction();
        captureMessagesSurfaceEvent({ action, outcome: 'succeeded' });
      } catch (err: unknown) {
        setError(getMessagesErrorMessage(err));
        captureMessagesSurfaceEvent({ action, outcome: 'failed' });
      } finally {
        if (actionInFlightRef.current === actionKey) {
          actionInFlightRef.current = null;
        }
        setBusyAction(null);
      }
    },
    [canWrite, getMessagesService, onLoadError, refreshAfterAction, selectedId],
  );

  const conversationReference = useMemo(
    () =>
      selectedConversation
        ? createSocialConversationReference(selectedConversation)
        : null,
    [selectedConversation],
  );

  const isConversationReferenced = Boolean(
    conversationReference &&
      references.some(
        (reference) =>
          getSocialInboxReferenceKey(reference) ===
          getSocialInboxReferenceKey(conversationReference),
      ),
  );

  const handleToggleConversationReference = useCallback(() => {
    if (!canAttachReferences || !conversationReference) {
      captureMessagesSurfaceEvent({
        action: 'attach-reference',
        outcome: 'blocked',
        referenceKind: 'social-conversation',
      });
      return;
    }

    setReferences((current) =>
      toggleSocialInboxReference(current, conversationReference),
    );
    captureMessagesSurfaceEvent({
      action: 'attach-reference',
      outcome: 'succeeded',
      referenceKind: 'social-conversation',
    });
  }, [canAttachReferences, conversationReference]);

  const handleToggleMessageReference = useCallback(
    (message: SocialMessageModel) => {
      if (!canAttachReferences || !selectedConversation) {
        captureMessagesSurfaceEvent({
          action: 'attach-reference',
          outcome: 'blocked',
          referenceKind: 'social-message',
        });
        return;
      }

      const reference = createSocialMessageReference(
        selectedConversation,
        message,
      );
      if (!reference) {
        captureMessagesSurfaceEvent({
          action: 'attach-reference',
          outcome: 'blocked',
          referenceKind: 'social-message',
        });
        return;
      }

      setReferences((current) =>
        toggleSocialInboxReference(current, reference),
      );
      captureMessagesSurfaceEvent({
        action: 'attach-reference',
        outcome: 'succeeded',
        referenceKind: 'social-message',
      });
    },
    [canAttachReferences, selectedConversation],
  );

  const isMessageReferenced = useCallback(
    (message: SocialMessageModel) =>
      references.some(
        (reference) =>
          reference.kind === 'social-message' &&
          reference.messageId === message.id,
      ),
    [references],
  );

  return {
    busyAction,
    draft,
    error,
    handleAction,
    handleApproveDraft,
    handleDraftChange,
    handleMarkAllRead,
    handleSuggestedReply,
    handleRejectDraft,
    handleStatusChange,
    handleSync,
    handleSyncResult,
    handleToggleConversationReference,
    handleToggleMessageReference,
    isConversationReferenced,
    isMessageReferenced,
    notice,
    references,
    setError,
    syncError,
    syncEvents,
    syncNotice,
  };
}
