import { useAgentThreadStatusPush } from '@genfeedai/agent/hooks/use-agent-thread-status-push';
import { useAgentThreadUpdate } from '@genfeedai/agent/hooks/use-agent-thread-update';
import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  forkAgentThread,
  readForkError,
} from '@genfeedai/agent/utils/fork-agent-thread.util';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { logger } from '@genfeedai/services/core/logger.service';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getApiErrorMessage,
  hasRenderableThreadId,
  isAuthError,
  isThreadGoneError,
  keepNewerRunStatus,
  sortThreads,
} from './agent-thread-list.helpers';

const AUTH_REQUIRED_MESSAGE =
  'Authentication required. Refresh the page or sign in again.';
const CONVERSATION_LIMIT = 50;

interface UseAgentThreadListParams {
  apiService: AgentApiService;
  isActive: boolean;
  /**
   * When set, conversations are hard-filtered to this brand. When null/undefined,
   * the list is full org (brand dropdown cleared).
   */
  brandId?: string | null;
  onNavigate?: (path: string) => void;
  resolveThreadHref?: (thread: AgentThread) => string;
}

/** True when the store already holds a thread this list would render. */
function hasCachedThreadsInScope(brandId: string | null): boolean {
  return useAgentChatStore
    .getState()
    .threads.some(
      (thread) =>
        (!brandId || thread.brandId === brandId) &&
        hasRenderableThreadId(thread),
    );
}

export function useAgentThreadList({
  apiService,
  isActive,
  brandId = null,
  onNavigate,
  resolveThreadHref,
}: UseAgentThreadListParams) {
  const threads = useAgentChatStore((s) => s.threads);
  const setThreads = useAgentChatStore((s) => s.setThreads);
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const threadUiBusyById = useAgentChatStore((s) => s.threadUiBusyById);
  const setActiveThread = useAgentChatStore((s) => s.setActiveThread);
  const setError = useAgentChatStore((s) => s.setError);
  const clearMessages = useAgentChatStore((s) => s.clearMessages);
  const clearThreadAttention = useAgentChatStore((s) => s.clearThreadAttention);
  const setMessages = useAgentChatStore((s) => s.setMessages);
  const setThreadPrompt = useAgentChatStore((s) => s.setThreadPrompt);
  const setActiveRun = useAgentChatStore((s) => s.setActiveRun);
  const setWorkEvents = useAgentChatStore((s) => s.setWorkEvents);
  const resetStreamState = useAgentChatStore((s) => s.resetStreamState);
  const resetActiveConversationState = useAgentChatStore(
    (s) => s.resetActiveConversationState,
  );
  const clearConversationCache = useAgentChatStore(
    (s) => s.clearConversationCache,
  );
  const cacheConversation = useAgentChatStore((s) => s.cacheConversation);
  const restoreCachedConversation = useAgentChatStore(
    (s) => s.restoreCachedConversation,
  );

  const { failure: updateFailure, runUpdate } = useAgentThreadUpdate();
  const [forkError, setForkError] = useState<string | null>(null);
  // A first visit with nothing cached is loading from the first paint, so the
  // "no threads" empty state never flashes before the first fetch.
  const [isLoading, setIsLoading] = useState(
    () => isActive && !hasCachedThreadsInScope(brandId),
  );
  // Opening the list later (inactive -> active) gets the same treatment in the
  // render that activates it, not one effect later.
  const [wasActive, setWasActive] = useState(isActive);
  if (wasActive !== isActive) {
    setWasActive(isActive);
    if (isActive && !hasCachedThreadsInScope(brandId)) {
      setIsLoading(true);
    }
  }
  // Bumped after every successful/failed load so soft refreshes still re-render
  // even when isLoading stays false (store mocks and no-op setState edge cases).
  const [, setListRevision] = useState(0);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewStatus, setViewStatus] = useState<AgentThreadStatus>(
    AgentThreadStatus.ACTIVE,
  );
  const [openMenuThreadId, setOpenMenuThreadId] = useState<string | null>(null);
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renamePendingRef = useRef(false);
  const renameSessionRef = useRef({
    draft: renameDraft,
    threadId: renamingThreadId,
  });
  renameSessionRef.current = { draft: renameDraft, threadId: renamingThreadId };

  const abortRef = useRef<AbortController | null>(null);
  const previousBrandIdRef = useRef(brandId);
  const menuButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  // When the operator picks Recent/Archived, keep that choice even if the open
  // thread is archived — auto-switch only applies until the next manual toggle
  // or a different thread is selected.
  const userPinnedViewRef = useRef<AgentThreadStatus | null>(null);
  const activeThreadStatus = useAgentChatStore((s) => {
    if (!s.activeThreadId) {
      return null;
    }
    return (
      s.threads.find((thread) => thread.id === s.activeThreadId)?.status ?? null
    );
  });

  const getThreadHref = useCallback(
    (thread: AgentThread) => {
      const base =
        resolveThreadHref?.(thread) ?? `${APP_ROUTES.AGENT.ROOT}/${thread.id}`;
      const decisionHref = thread.decisionHref;
      const queryIndex = decisionHref?.indexOf('?') ?? -1;
      if (queryIndex === -1 || base.includes('?') || !decisionHref) {
        return base;
      }
      return `${base}${decisionHref.slice(queryIndex)}`;
    },
    [resolveThreadHref],
  );
  const getNewThreadHref = useCallback(() => APP_ROUTES.AGENT.NEW, []);

  // use-effect-audit: ignore focuses the rename input in the DOM
  useEffect(() => {
    if (renamingThreadId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingThreadId]);

  const loadThreads = useCallback(async (): Promise<boolean> => {
    if (!isActive) {
      return true;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    // Only flip loading when the store is empty so thread switches / soft
    // refreshes do not replace the list with a spinner.
    const hasExistingThreads = useAgentChatStore.getState().threads.length > 0;
    if (!hasExistingThreads) {
      setIsLoading(true);
    }
    try {
      const data = await apiService.getThreads(
        {
          limit: CONVERSATION_LIMIT,
          status: viewStatus,
          brandId: brandId || undefined,
        },
        controller.signal,
      );
      if (controller.signal.aborted || abortRef.current !== controller) {
        return false;
      }
      setAuthError(null);
      setLoadError(null);
      const matchesBrandScope = (thread: {
        brandId?: string | null;
      }): boolean => !brandId || thread.brandId === brandId;
      const renderableData = data.filter(
        (thread) => hasRenderableThreadId(thread) && matchesBrandScope(thread),
      );
      const { threads: current, activeThreadId: currentActiveId } =
        useAgentChatStore.getState();
      const renderableCurrent = current.filter(
        (thread) => hasRenderableThreadId(thread) && matchesBrandScope(thread),
      );
      const apiIds = new Set(renderableData.map((item) => item.id));

      // Keep the open thread visible while the list filter is still catching up
      // with it — an archived deep link before the view auto-flips, or a
      // brand-scoped upsert that landed before the API page. An explicit
      // Recent/Archived pick is not a timing gap: honour it and let the open
      // thread drop out of the list it does not belong to, so an archived
      // thread never renders inside Recent.
      const openThread =
        currentActiveId && !apiIds.has(currentActiveId)
          ? (renderableCurrent.find((t) => t.id === currentActiveId) ??
            current.find(
              (t) =>
                t.id === currentActiveId &&
                hasRenderableThreadId(t) &&
                matchesBrandScope(t),
            ) ??
            null)
          : null;
      const activeThread =
        openThread &&
        (userPinnedViewRef.current == null || openThread.status === viewStatus)
          ? openThread
          : null;

      const RECENT_THRESHOLD_MS = 15_000;
      const now = Date.now();
      const recentLocalThreads =
        viewStatus === AgentThreadStatus.ACTIVE
          ? renderableCurrent.filter(
              (thread) =>
                !apiIds.has(thread.id) &&
                thread.id !== currentActiveId &&
                thread.createdAt &&
                now - new Date(thread.createdAt).getTime() <
                  RECENT_THRESHOLD_MS,
            )
          : [];

      const preserved = activeThread
        ? [activeThread, ...recentLocalThreads]
        : recentLocalThreads;
      // A push that landed while this request was in flight can be newer than
      // the response; keep the row that already holds the newer status.
      const currentById = new Map(current.map((thread) => [thread.id, thread]));
      setThreads(
        sortThreads([
          ...preserved,
          ...renderableData.map((thread) =>
            keepNewerRunStatus(thread, currentById.get(thread.id)),
          ),
        ]),
      );
      setListRevision((revision) => revision + 1);
      return true;
    } catch (error) {
      if (controller.signal.aborted || abortRef.current !== controller) {
        return false;
      }
      if (isAuthError(error)) {
        setAuthError(AUTH_REQUIRED_MESSAGE);
        setLoadError(null);
        setListRevision((revision) => revision + 1);
        return false;
      }
      setLoadError(
        getApiErrorMessage(error, 'Failed to load threads. Please try again.'),
      );
      setListRevision((revision) => revision + 1);
      return false;
    } finally {
      if (abortRef.current === controller && !controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [apiService, brandId, isActive, setThreads, viewStatus]);

  useAgentThreadStatusPush({ isActive, reloadThreads: loadThreads });

  // Brand scope changes must clear the previous list, but this must happen in
  // an effect. Writing to the Zustand store during render causes React to
  // update the parent layout while AgentThreadList is still rendering.
  // The active conversation belongs to the previous scope too, so it gets the
  // same full reset the main chat uses (setActiveThread(null) +
  // resetActiveConversationState) — clearing threads alone would leave stale
  // messages, preset, run and stream state rendering under the new brand.
  // use-effect-audit: ignore resets the conversation stores when the brand changes
  useEffect(() => {
    if (!isActive || previousBrandIdRef.current === brandId) {
      return;
    }

    previousBrandIdRef.current = brandId;
    setThreads([]);
    setActiveThread(null);
    resetActiveConversationState();
    // Cached conversations belong to the brand being left. Keeping them would
    // let a switch back into an out-of-scope thread paint its old messages
    // before the fetch that should have denied it ever returns.
    clearConversationCache();
    setIsLoading(true);
  }, [
    brandId,
    clearConversationCache,
    isActive,
    resetActiveConversationState,
    setActiveThread,
    setThreads,
  ]);

  // Retry uses effect-scoped setTimeout; cleanup clears it + aborts in-flight fetch.
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup
  // use-effect-audit: ignore abortable thread list fetch
  useEffect(() => {
    if (!isActive) {
      abortRef.current?.abort();
      setIsLoading(false);
      return;
    }

    const abortController = new AbortController();
    let retryTimeoutId: ReturnType<typeof setTimeout> | undefined;
    let retryCount = 0;

    const clearRetryTimeout = (): void => {
      if (retryTimeoutId !== undefined) {
        clearTimeout(retryTimeoutId);
        retryTimeoutId = undefined;
      }
    };

    const scheduleRetry = (): void => {
      clearRetryTimeout();
      if (abortController.signal.aborted || retryCount >= 3) {
        return;
      }
      retryCount += 1;
      const delayMs = retryCount * 1000;
      retryTimeoutId = setTimeout(() => {
        retryTimeoutId = undefined;
        void run();
      }, delayMs);
    };

    const run = async (): Promise<void> => {
      if (abortController.signal.aborted) {
        return;
      }

      const loaded = await loadThreads();
      if (loaded || abortController.signal.aborted) {
        return;
      }

      scheduleRetry();
    };

    void run();

    return () => {
      abortController.abort();
      clearRetryTimeout();
      abortRef.current?.abort();
    };
  }, [isActive, loadThreads]);

  const prevActiveIdRef = useRef(activeThreadId);
  // use-effect-audit: ignore reloads the thread list from the API when the active thread is missing
  useEffect(() => {
    if (
      isActive &&
      viewStatus === AgentThreadStatus.ACTIVE &&
      activeThreadId &&
      activeThreadId !== prevActiveIdRef.current &&
      !threads.some((c) => c.id === activeThreadId)
    ) {
      loadThreads();
    }
    prevActiveIdRef.current = activeThreadId;
  }, [activeThreadId, isActive, threads, loadThreads, viewStatus]);

  // The sidebar view follows the open thread in both directions: deep-linking
  // into an archived thread must not leave it on Recent ("No threads"), and
  // opening an active thread afterwards must not strand it on Archived with no
  // way back. Opening a different thread clears the manual pin first, so the
  // Recent/Archived menu only wins for the thread it was chosen on — that reset
  // lives in this effect rather than a sibling so it is guaranteed to run
  // before the view decision it gates.
  const previousActiveForViewRef = useRef(activeThreadId);
  useEffect(() => {
    if (previousActiveForViewRef.current !== activeThreadId) {
      previousActiveForViewRef.current = activeThreadId;
      userPinnedViewRef.current = null;
    }

    if (!isActive || !activeThreadId || !activeThreadStatus) {
      return;
    }

    if (userPinnedViewRef.current != null) {
      return;
    }

    if (activeThreadStatus !== viewStatus) {
      setViewStatus(activeThreadStatus);
    }
  }, [activeThreadId, activeThreadStatus, isActive, viewStatus]);

  const handleSelect = useCallback(
    async (thread: AgentThread) => {
      clearThreadAttention(thread.id);
      if (thread.id === activeThreadId) {
        return;
      }

      if (onNavigate) {
        // The persistent Agent shell renders from the shared store, while
        // `router.push` cannot update its route prop until the RSC response
        // commits. Paint a prefetched/cached target immediately so a warm
        // thread switch is not held hostage by that network round trip.
        const currentActiveThreadId =
          useAgentChatStore.getState().activeThreadId;
        if (currentActiveThreadId) {
          cacheConversation(currentActiveThreadId);
        }
        if (restoreCachedConversation(thread.id)) {
          setActiveThread(thread.id);
        }
        onNavigate(getThreadHref(thread));
        return;
      }

      setActiveThread(thread.id);

      abortRef.current?.abort();
      abortRef.current = new AbortController();

      setMessages([]);
      setWorkEvents([]);
      setActiveRun(null);
      resetStreamState();

      try {
        const messages = await apiService.getMessages(
          thread.id,
          { limit: 100 },
          abortRef.current.signal,
        );
        setAuthError(null);
        setLoadError(null);
        setMessages(messages);
        try {
          const convo = await apiService.getThread(
            thread.id,
            abortRef.current.signal,
          );
          setThreadPrompt(thread.id, convo.systemPrompt ?? undefined);
        } catch {
          // ignore metadata load failure
        }
      } catch (error) {
        if (abortRef.current?.signal.aborted) {
          return;
        }
        if (isAuthError(error)) {
          setAuthError(AUTH_REQUIRED_MESSAGE);
          setError(AUTH_REQUIRED_MESSAGE);
          return;
        }
        setLoadError(
          getApiErrorMessage(error, 'Failed to open thread. Please try again.'),
        );
      }
    },
    [
      activeThreadId,
      apiService,
      cacheConversation,
      clearThreadAttention,
      getThreadHref,
      onNavigate,
      setError,
      setActiveRun,
      setActiveThread,
      setThreadPrompt,
      setMessages,
      setWorkEvents,
      resetStreamState,
      restoreCachedConversation,
    ],
  );

  const handleArchiveFromMenu = useCallback(
    async (thread: AgentThread) => {
      try {
        const archived = await runUpdate(
          thread.id,
          (signal) => apiService.archiveThread(thread.id, signal),
          {
            onError: (error) => {
              if (isThreadGoneError(error)) {
                setThreads(
                  useAgentChatStore
                    .getState()
                    .threads.filter((item) => item.id !== thread.id),
                );
              } else {
                logger.error('Failed to archive thread', {
                  error,
                  threadId: thread.id,
                });
              }
            },
          },
        );
        if (!archived) return;
        const currentThreads = useAgentChatStore.getState().threads;
        // Drop from Recent immediately. If this is the open thread and we stay
        // on the URL, keep a store row with status archived so isReadOnly flips
        // even before the next getThread.
        if (thread.id === activeThreadId) {
          setThreads(
            currentThreads.map((item) =>
              item.id === thread.id
                ? {
                    ...item,
                    ...archived,
                    status: archived.status ?? AgentThreadStatus.ARCHIVED,
                  }
                : item,
            ),
          );
          if (onNavigate) {
            // Leave the archived row behind so Active list reloads cleanly;
            // do not keep this thread selected under /agent/new.
            setActiveThread(null);
            clearMessages();
            resetActiveConversationState();
            onNavigate(getNewThreadHref());
          }
        } else {
          setThreads(currentThreads.filter((item) => item.id !== thread.id));
        }
      } finally {
        setOpenMenuThreadId(null);
      }
    },
    [
      apiService,
      activeThreadId,
      clearMessages,
      getNewThreadHref,
      onNavigate,
      resetActiveConversationState,
      runUpdate,
      setActiveThread,
      setThreads,
    ],
  );

  const handleUnarchiveFromMenu = useCallback(
    async (thread: AgentThread) => {
      try {
        const restored = await runUpdate(
          thread.id,
          (signal) => apiService.unarchiveThread(thread.id, signal),
          {
            onError: (error) => {
              if (!isThreadGoneError(error))
                logger.error('Failed to unarchive thread', {
                  error,
                  threadId: thread.id,
                });
            },
          },
        );
        if (!restored) return;
        const currentThreads = useAgentChatStore.getState().threads;
        setThreads(currentThreads.filter((item) => item.id !== thread.id));
      } finally {
        setOpenMenuThreadId(null);
      }
    },
    [apiService, runUpdate, setThreads],
  );

  const clearForkError = useCallback(() => setForkError(null), []);

  const handleForkThread = useCallback(
    async (thread: AgentThread) => {
      setForkError(null);
      try {
        const branchedThread = await forkAgentThread(apiService, thread);
        const currentThreads = useAgentChatStore.getState().threads;
        setThreads(
          sortThreads([
            branchedThread,
            ...currentThreads.filter((item) => item.id !== branchedThread.id),
          ]),
        );

        if (onNavigate) {
          onNavigate(getThreadHref(branchedThread));
          return;
        }

        clearMessages();
        setMessages([]);
        setWorkEvents([]);
        setActiveRun(null);
        resetStreamState();
        setActiveThread(branchedThread.id);
      } catch (error) {
        logger.error('Failed to branch thread', { error, threadId: thread.id });
        setForkError(readForkError(error));
      } finally {
        setOpenMenuThreadId(null);
      }
    },
    [
      apiService,
      clearMessages,
      getThreadHref,
      onNavigate,
      resetStreamState,
      setActiveRun,
      setActiveThread,
      setMessages,
      setThreads,
      setWorkEvents,
    ],
  );

  const handleTogglePinned = useCallback(
    async (thread: AgentThread) => {
      try {
        const updatedThread = await runUpdate(
          thread.id,
          (signal) =>
            thread.isPinned
              ? apiService.unpinThread(thread.id, signal)
              : apiService.pinThread(thread.id, signal),
          {
            onError: (error) => {
              if (!isThreadGoneError(error))
                logger.error('Failed to update thread pin', {
                  error,
                  threadId: thread.id,
                });
            },
          },
        );
        if (!updatedThread) return;
        const currentThreads = useAgentChatStore.getState().threads;
        setThreads(
          sortThreads(
            currentThreads.map((item) =>
              item.id === thread.id ? { ...item, ...updatedThread } : item,
            ),
          ),
        );
      } finally {
        setOpenMenuThreadId(null);
      }
    },
    [apiService, runUpdate, setThreads],
  );

  const handleArchiveAllThreads = useCallback(async () => {
    try {
      await apiService.archiveAllThreads(brandId || undefined);
      const currentThreads = useAgentChatStore.getState().threads;
      const archivedActiveThread = currentThreads.some(
        (thread) => thread.id === activeThreadId,
      );

      setThreads([]);

      if (archivedActiveThread) {
        clearMessages();
        if (onNavigate) {
          onNavigate(getNewThreadHref());
        }
      }
    } catch (error) {
      logger.error('Failed to archive threads', { error });
    }
  }, [
    activeThreadId,
    apiService,
    brandId,
    clearMessages,
    getNewThreadHref,
    onNavigate,
    setThreads,
  ]);

  const handleStartRename = useCallback((thread: AgentThread) => {
    setOpenMenuThreadId(null);
    setRenamingThreadId(thread.id);
    setRenameDraft(thread.title || 'Untitled');
  }, []);

  const handleCancelRename = useCallback(() => {
    setRenamingThreadId(null);
    setRenameDraft('');
  }, []);

  const handleSubmitRename = useCallback(
    async (thread: AgentThread, isExplicit = true) => {
      if (renamePendingRef.current || (!isExplicit && updateFailure)) return;
      const trimmedTitle = renameDraft.trim();

      if (!trimmedTitle || trimmedTitle === (thread.title || 'Untitled')) {
        handleCancelRename();
        return;
      }

      renamePendingRef.current = true;
      const session = renameSessionRef.current;
      try {
        const updatedThread = await runUpdate(
          thread.id,
          (signal) =>
            apiService.updateThread(thread.id, { title: trimmedTitle }, signal),
          {
            onError: (error) => {
              if (!isThreadGoneError(error))
                logger.error('Failed to rename thread', {
                  error,
                  threadId: thread.id,
                });
            },
          },
        );
        if (!updatedThread) return;
        const currentThreads = useAgentChatStore.getState().threads;
        setThreads(
          sortThreads(
            currentThreads.map((item) =>
              item.id === thread.id ? { ...item, ...updatedThread } : item,
            ),
          ),
        );
        if (
          renameSessionRef.current.draft === session.draft &&
          renameSessionRef.current.threadId === session.threadId
        ) {
          handleCancelRename();
        }
      } finally {
        renamePendingRef.current = false;
      }
    },
    [
      apiService,
      handleCancelRename,
      renameDraft,
      runUpdate,
      setThreads,
      updateFailure,
    ],
  );

  const handleThreadContextMenu = useCallback(
    (event: React.MouseEvent, threadId: string) => {
      event.preventDefault();
      event.stopPropagation();
      setOpenMenuThreadId(threadId);
      menuButtonRefs.current[threadId]?.focus();
    },
    [],
  );

  const isArchivedView = viewStatus === AgentThreadStatus.ARCHIVED;

  const renderableThreads = useMemo(() => {
    const scopedThreads = brandId
      ? threads.filter((thread) => thread.brandId === brandId)
      : threads;
    return scopedThreads.filter(hasRenderableThreadId);
  }, [brandId, threads]);
  const pinnedThreads = useMemo(
    () => renderableThreads.filter((thread) => thread.isPinned),
    [renderableThreads],
  );
  const regularThreads = useMemo(
    () => renderableThreads.filter((thread) => !thread.isPinned),
    [renderableThreads],
  );

  const shouldShowEmptyState =
    !isLoading && !authError && !loadError && renderableThreads.length === 0;

  const shouldShowLoadFailureState =
    !isLoading &&
    !authError &&
    Boolean(loadError) &&
    renderableThreads.length === 0;

  const shouldShowHeader =
    !authError && !shouldShowLoadFailureState && !isLoading;

  const handleToggleView = useCallback(() => {
    setViewStatus((current) => {
      const next =
        current === AgentThreadStatus.ACTIVE
          ? AgentThreadStatus.ARCHIVED
          : AgentThreadStatus.ACTIVE;
      userPinnedViewRef.current = next;
      return next;
    });
  }, []);

  const handleRetryLoad = useCallback(() => {
    loadThreads().catch(() => undefined);
  }, [loadThreads]);

  const handleRefresh = useCallback(async (): Promise<void> => {
    await loadThreads();
  }, [loadThreads]);

  return {
    threads: renderableThreads,
    activeThreadId,
    threadUiBusyById,
    isLoading,
    authError,
    loadError,
    updateFailure,
    forkError,
    clearForkError,
    viewStatus,
    openMenuThreadId,
    renamingThreadId,
    renameDraft,
    renameInputRef,
    menuButtonRefs,
    isArchivedView,
    pinnedThreads,
    regularThreads,
    shouldShowEmptyState,
    shouldShowLoadFailureState,
    shouldShowHeader,
    getThreadHref,
    setRenameDraft,
    setOpenMenuThreadId,
    handleSelect,
    handleArchiveFromMenu,
    handleUnarchiveFromMenu,
    handleForkThread,
    handleTogglePinned,
    handleArchiveAllThreads,
    handleStartRename,
    handleCancelRename,
    handleSubmitRename,
    handleThreadContextMenu,
    handleToggleView,
    handleRetryLoad,
    handleRefresh,
  };
}
