'use client';

import {
  type AgentApiService,
  type AgentThread,
  useAgentChatStore,
} from '@genfeedai/agent';
import { AgentThreadKind, AgentThreadStatus } from '@genfeedai/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';
import type {
  ThreadListPages,
  ThreadListRequest,
} from '@/components/workspace-shell/props/agent-thread-directory.props';

const THREAD_PAGE_SIZE = 30;

/**
 * The page to ask for next, or undefined once a short page ended the list. The
 * endpoint pages by offset and reports no total, so every loaded thread that
 * was resolved or deleted since moves the rest of the list up by one; asking
 * from where the list now continues keeps those threads from being skipped.
 */
function getNextThreadPage(
  lastPage: AgentThread[],
  pages: AgentThread[][],
  lastPageNumber: number,
): number | undefined {
  if (lastPage.length < THREAD_PAGE_SIZE) return undefined;

  const earlierIds = new Set(
    pages
      .slice(0, -1)
      .flat()
      .map((thread) => thread.id),
  );
  if (lastPage.every((thread) => earlierIds.has(thread.id))) {
    return lastPageNumber + 1;
  }
  const loadedIds = new Set(pages.flat().map((thread) => thread.id));
  const stillActiveCount = useAgentChatStore
    .getState()
    .threads.filter(
      (thread) =>
        loadedIds.has(thread.id) &&
        thread.status !== AgentThreadStatus.ARCHIVED,
    ).length;
  return stillActiveCount === loadedIds.size
    ? lastPageNumber + 1
    : Math.min(
        lastPageNumber,
        Math.floor(stillActiveCount / THREAD_PAGE_SIZE),
      ) + 1;
}

/** Whether the newest page brought a thread the list had not shown before. */
function hasNewThread(pages: AgentThread[][], brandId: string | null): boolean {
  const earlierIds = new Set(
    pages
      .slice(0, -1)
      .flat()
      .map((thread) => thread.id),
  );
  return (pages.at(-1) ?? []).some(
    (thread) =>
      !earlierIds.has(thread.id) &&
      thread.kind !== AgentThreadKind.MASTER &&
      (!brandId || thread.brandId === brandId),
  );
}

/**
 * Reads the organization's active threads into the agent store, page by page:
 * the newest first, the next page on request, and every page for a search.
 */
export function useThreadListPages(
  agentApiService: AgentApiService | null,
  organizationId: string | null | undefined,
): ThreadListPages {
  const [isLoadingPages, setIsLoadingPages] = useState(false);
  const runningRef = useRef<ThreadListRequest | null>(null);
  // What `retryLoad` repeats when a further page could not be read.
  const lastRequestRef = useRef<ThreadListRequest | null>(null);
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isError,
    isFetchNextPageError,
    isFetching,
    isPending,
    refetch,
  } = useInfiniteQuery({
    enabled: agentApiService !== null && !!organizationId,
    // The agent store drops its threads with the organization, so the pages
    // must not outlive it either.
    gcTime: 0,
    getNextPageParam: getNextThreadPage,
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => {
      if (!agentApiService) throw new Error('Authentication required');
      const loaded = await agentApiService.getThreads(
        {
          limit: THREAD_PAGE_SIZE,
          page: pageParam,
          status: AgentThreadStatus.ACTIVE,
        },
        signal,
      );
      // The agent store is the list's one home; a load the operator already
      // left behind must not fill the next organization's.
      signal.throwIfAborted();
      // Keep what earlier pages brought, and a thread the page opened meanwhile
      // that may be older than any page read so far.
      const loadedIds = new Set(loaded.map((thread) => thread.id));
      const { setThreads, threads } = useAgentChatStore.getState();
      setThreads([
        ...loaded,
        ...threads.filter((thread) => !loadedIds.has(thread.id)),
      ]);
      return loaded;
    },
    queryKey: ['agent-thread-directory', organizationId],
    refetchOnWindowFocus: false,
    staleTime: 0,
  });

  const loadPages = useCallback(
    async (request: ThreadListRequest): Promise<void> => {
      if (runningRef.current) {
        // One reader at a time; a search makes the running one read to the end.
        if (request.isAll) runningRef.current.isAll = true;
        return;
      }
      if (data && !hasNextPage) return;

      runningRef.current = request;
      lastRequestRef.current = request;
      setIsLoadingPages(true);
      try {
        let previous = data;
        while (true) {
          const result = await fetchNextPage();
          // The same pages back means the read was dropped, for instance
          // because the organization changed.
          if (
            result.isError ||
            !result.data ||
            result.data === previous ||
            !result.hasNextPage ||
            (!request.isAll && hasNewThread(result.data.pages, request.brandId))
          ) {
            return;
          }
          previous = result.data;
        }
      } finally {
        runningRef.current = null;
        setIsLoadingPages(false);
      }
    },
    [data, fetchNextPage, hasNextPage],
  );

  const loadMore = useCallback(
    (brandId: string | null) => void loadPages({ brandId, isAll: false }),
    [loadPages],
  );
  const loadAll = useCallback(
    () => void loadPages({ brandId: null, isAll: true }),
    [loadPages],
  );
  const retryLoad = useCallback(() => {
    if (isFetchNextPageError && lastRequestRef.current) {
      void loadPages({ ...lastRequestRef.current });
      return;
    }
    void refetch();
  }, [isFetchNextPageError, loadPages, refetch]);

  const paging = useMemo(
    () => ({
      hasMore: hasNextPage,
      isLoadingMore: isLoadingPages,
      loadAll,
      loadMore,
    }),
    [hasNextPage, isLoadingPages, loadAll, loadMore],
  );

  return {
    hasLoadFailed: isError && !isFetching && !isLoadingPages,
    isLoadingFirstPage: isPending || (isFetching && !isLoadingPages),
    paging,
    retryLoad,
  };
}
