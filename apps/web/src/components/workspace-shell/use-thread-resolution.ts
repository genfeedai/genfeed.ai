'use client';

import {
  AgentApiRequestError,
  type AgentThread,
  useAgentChatStore,
} from '@genfeedai/agent';
import { AgentThreadKind, AgentThreadStatus } from '@genfeedai/contracts';
import { logger } from '@genfeedai/services/core/logger.service';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ThreadResolutionApi,
  ThreadResolutionState,
} from '@/features/agents/props/thread-resolution.props';

const RESOLVED_LIST_LIMIT = 50;
// The list endpoint reports no total, so a short page marks the end. The cap
// stops the first load from looping the client forever; past it, the operator
// pages on with "Load more", one page at a time.
const RESOLVED_LIST_MAX_PAGES = 100;

async function readArchivedPage(
  api: ThreadResolutionApi,
  page: number,
  signal: AbortSignal,
) {
  const read = () =>
    api.getThreads(
      { limit: RESOLVED_LIST_LIMIT, page, status: AgentThreadStatus.ARCHIVED },
      signal,
    );
  try {
    return await read();
  } catch (error) {
    if (
      signal.aborted ||
      !(error instanceof AgentApiRequestError) ||
      error.source !== 'network'
    )
      throw error;
    return read();
  }
}

/**
 * Which threads are resolved, for the master workspace: the Threads panel and
 * the cards in the master conversation both read this one state. Resolved is
 * the thread's archived status, so it survives a reload and needs no new
 * field; reopening makes the thread active again. All of it belongs to one
 * organization: a change drops it, with every request still in flight.
 */
export function useThreadResolution(
  apiService: ThreadResolutionApi | null,
  organizationId: string | null,
): ThreadResolutionState {
  const updateThread = useAgentChatStore((state) => state.updateThread);
  const upsertThread = useAgentChatStore((state) => state.upsertThread);
  const storeThreads = useAgentChatStore((state) => state.threads);
  const [resolvedById, setResolvedById] = useState<
    ReadonlyMap<string, AgentThread>
  >(new Map());
  const [pendingThreadIds, setPendingThreadIds] = useState<ReadonlySet<string>>(
    new Set(),
  );

  // The next archived page to ask for, or null once a short page ended the list.
  const [nextResolvedPage, setNextResolvedPage] = useState<number | null>(null);
  const [isLoadingMoreResolved, setIsLoadingMoreResolved] = useState(false);
  const [hasReadResolved, setHasReadResolved] = useState(false);
  // Cancels everything this organization still has in flight.
  const scopeControllerRef = useRef<AbortController | null>(null);

  useResetOnChange([organizationId], () => {
    setResolvedById(new Map());
    setPendingThreadIds(new Set());
    setNextResolvedPage(null);
    setIsLoadingMoreResolved(false);
    setHasReadResolved(false);
  });

  const mergeResolved = useCallback((loaded: readonly AgentThread[]) => {
    setResolvedById((current) => {
      const next = new Map(current);
      for (const thread of loaded) {
        if (thread.kind !== AgentThreadKind.MASTER) {
          next.set(thread.id, thread);
        }
      }
      return next;
    });
  }, []);

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!organizationId || !apiService) {
      return;
    }

    const controller = new AbortController();
    scopeControllerRef.current = controller;
    const loadResolvedThreads = async (): Promise<void> => {
      for (let page = 1; page <= RESOLVED_LIST_MAX_PAGES; page += 1) {
        let loaded: AgentThread[];
        try {
          loaded = await readArchivedPage(apiService, page, controller.signal);
        } catch (error: unknown) {
          if (!controller.signal.aborted) {
            logger.error('Failed to load resolved threads', { error });
            // "Load more" retries from the page that failed.
            setNextResolvedPage(page);
          }
          return;
        }
        if (controller.signal.aborted) {
          return;
        }
        mergeResolved(loaded);
        if (loaded.length < RESOLVED_LIST_LIMIT) {
          return;
        }
      }
      setNextResolvedPage(RESOLVED_LIST_MAX_PAGES + 1);
    };

    void loadResolvedThreads().finally(() => {
      if (!controller.signal.aborted) {
        setHasReadResolved(true);
      }
    });

    return () => controller.abort();
  }, [apiService, mergeResolved, organizationId]);

  const loadMoreResolved = useCallback(async () => {
    const signal = scopeControllerRef.current?.signal;
    if (
      !apiService ||
      !signal ||
      nextResolvedPage === null ||
      isLoadingMoreResolved
    ) {
      return;
    }
    setIsLoadingMoreResolved(true);
    try {
      const loaded = await readArchivedPage(
        apiService,
        nextResolvedPage,
        signal,
      );
      if (signal.aborted) {
        return;
      }
      mergeResolved(loaded);
      setNextResolvedPage(
        loaded.length < RESOLVED_LIST_LIMIT ? null : nextResolvedPage + 1,
      );
    } catch (error: unknown) {
      if (!signal.aborted) {
        logger.error('Failed to load more resolved threads', {
          error,
          page: nextResolvedPage,
        });
      }
    } finally {
      if (!signal.aborted) {
        setIsLoadingMoreResolved(false);
      }
    }
  }, [apiService, isLoadingMoreResolved, mergeResolved, nextResolvedPage]);

  // The store wins where it knows a thread: reopened elsewhere means active.
  const resolvedThreads = useMemo(() => {
    const merged = new Map(resolvedById);
    for (const thread of storeThreads) {
      if (thread.status === AgentThreadStatus.ARCHIVED) {
        merged.set(thread.id, thread);
      } else if (thread.status === AgentThreadStatus.ACTIVE) {
        merged.delete(thread.id);
      }
    }
    return [...merged.values()]
      .filter((thread) => thread.kind !== AgentThreadKind.MASTER)
      .toSorted((left, right) =>
        (right.updatedAt ?? right.createdAt).localeCompare(
          left.updatedAt ?? left.createdAt,
        ),
      );
  }, [resolvedById, storeThreads]);

  const resolvedIds = useMemo(
    () => new Set(resolvedThreads.map((thread) => thread.id)),
    [resolvedThreads],
  );

  const setPending = useCallback((threadId: string, isPending: boolean) => {
    setPendingThreadIds((current) => {
      const next = new Set(current);
      if (isPending) {
        next.add(threadId);
      } else {
        next.delete(threadId);
      }
      return next;
    });
  }, []);

  const resolveThread = useCallback(
    async (threadId: string) => {
      const signal = scopeControllerRef.current?.signal;
      if (!apiService || !signal) {
        return;
      }
      setPending(threadId, true);
      try {
        const archived = await apiService.archiveThread(threadId);
        if (signal.aborted) {
          return;
        }
        const resolved: AgentThread = {
          ...archived,
          status: AgentThreadStatus.ARCHIVED,
        };
        setResolvedById((current) => new Map(current).set(threadId, resolved));
        updateThread(threadId, { status: AgentThreadStatus.ARCHIVED });
      } catch (error: unknown) {
        logger.error('Failed to resolve thread', { error, threadId });
      } finally {
        if (!signal.aborted) {
          setPending(threadId, false);
        }
      }
    },
    [apiService, setPending, updateThread],
  );

  const reopenThread = useCallback(
    async (threadId: string) => {
      const signal = scopeControllerRef.current?.signal;
      if (!apiService || !signal) {
        return;
      }
      setPending(threadId, true);
      try {
        const restored = await apiService.unarchiveThread(threadId);
        if (signal.aborted) {
          return;
        }
        setResolvedById((current) => {
          const next = new Map(current);
          next.delete(threadId);
          return next;
        });
        upsertThread({ ...restored, status: AgentThreadStatus.ACTIVE });
      } catch (error: unknown) {
        logger.error('Failed to reopen thread', { error, threadId });
      } finally {
        if (!signal.aborted) {
          setPending(threadId, false);
        }
      }
    },
    [apiService, setPending, upsertThread],
  );

  const isResolved = useCallback(
    (threadId: string) => resolvedIds.has(threadId),
    [resolvedIds],
  );
  const isPending = useCallback(
    (threadId: string) => pendingThreadIds.has(threadId),
    [pendingThreadIds],
  );

  return {
    hasMoreResolved: nextResolvedPage !== null,
    isLoadingMoreResolved,
    isLoadingResolved:
      apiService !== null && organizationId !== null && !hasReadResolved,
    isPending,
    isResolved,
    loadMoreResolved,
    pendingThreadIds,
    reopenThread,
    resolveThread,
    resolvedThreads,
  };
}
