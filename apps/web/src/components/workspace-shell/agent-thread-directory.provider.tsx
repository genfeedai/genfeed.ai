'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useAgentChatStore } from '@genfeedai/agent';
import { useResetAgentOnOrganizationChange } from '@genfeedai/agent/hooks/use-reset-agent-on-organization-change';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useQuery } from '@tanstack/react-query';
import { usePathname } from 'next/navigation';
import { createContext, use, useCallback, useMemo, useState } from 'react';
import { extractAgentConversationId } from '@/components/layouts/protected/app-protected-layout.breadcrumb';
import type {
  AgentThreadDirectory,
  AgentThreadDirectoryProviderProps,
} from '@/components/workspace-shell/props/agent-thread-directory.props';
import { useAgentThreadLinks } from '@/components/workspace-shell/use-agent-thread-links';
import { useThreadResolution } from '@/components/workspace-shell/use-thread-resolution';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';

const THREAD_LIST_LIMIT = 30;

const AgentThreadDirectoryContext = createContext<AgentThreadDirectory | null>(
  null,
);

/** The assistant, a new thread or one thread: what the agent page can show. */
function isConversationPath(pathname: string): boolean {
  const route = normalizeProtectedPathname(pathname);
  return (
    route === APP_ROUTES.AGENT.ROOT ||
    route === APP_ROUTES.AGENT.NEW ||
    extractAgentConversationId(pathname) !== null
  );
}

/**
 * Holds the thread list above every page, so the sidebar lists the same
 * threads on every route and the agent page resolves and opens them through
 * the same state.
 */
export function AgentThreadDirectoryProvider({
  agentApiService,
  children,
}: AgentThreadDirectoryProviderProps) {
  const { organizationId } = useBrand();
  useResetAgentOnOrganizationChange(organizationId);
  const threads = useAgentChatStore((state) => state.threads);
  const setThreads = useAgentChatStore((state) => state.setThreads);
  const pathname = usePathname();
  const { orgSlug } = useOrgUrl();
  const [lastConversationPath, setLastConversationPath] = useState(
    isConversationPath(pathname) ? pathname : null,
  );
  useResetOnChange([pathname], () => {
    if (isConversationPath(pathname)) setLastConversationPath(pathname);
  });
  // A conversation of the organization the operator left is not theirs to
  // go back to.
  const lastConversationHref = lastConversationPath?.startsWith(`/${orgSlug}/`)
    ? lastConversationPath
    : null;
  const resolution = useThreadResolution(
    agentApiService,
    organizationId || null,
  );
  const { buildThreadHref } = useAgentThreadLinks(resolution.resolvedThreads);

  const {
    isError,
    isFetching,
    isPending,
    refetch: reloadThreads,
  } = useQuery({
    enabled: agentApiService !== null && !!organizationId,
    queryFn: async ({ signal }) => {
      if (!agentApiService) throw new Error('Authentication required');
      const loaded = await agentApiService.getThreads(
        { limit: THREAD_LIST_LIMIT, status: AgentThreadStatus.ACTIVE },
        signal,
      );
      // The agent store is the list's one home; a load the operator already
      // left behind must not fill the next organization's.
      signal.throwIfAborted();
      // A thread the page opened meanwhile may be older than this first page.
      const loadedIds = new Set(loaded.map((thread) => thread.id));
      setThreads([
        ...loaded,
        ...useAgentChatStore
          .getState()
          .threads.filter((thread) => !loadedIds.has(thread.id)),
      ]);
      return loaded.length;
    },
    queryKey: ['agent-thread-directory', organizationId],
    refetchOnWindowFocus: false,
    staleTime: 0,
  });

  const hasLoadFailed = isError && !isFetching;
  const isLoading =
    threads.length === 0 && !hasLoadFailed && (isPending || isFetching);
  const retryLoad = useCallback(() => {
    void reloadThreads();
  }, [reloadThreads]);
  const directory = useMemo<AgentThreadDirectory>(
    () => ({
      agentApiService,
      buildThreadHref,
      hasLoadFailed,
      isLoading,
      resolution,
      lastConversationHref,
      retryLoad,
    }),
    [
      agentApiService,
      buildThreadHref,
      hasLoadFailed,
      isLoading,
      lastConversationHref,
      resolution,
      retryLoad,
    ],
  );

  return (
    <AgentThreadDirectoryContext value={directory}>
      {children}
    </AgentThreadDirectoryContext>
  );
}

export function useAgentThreadDirectory(): AgentThreadDirectory {
  const directory = use(AgentThreadDirectoryContext);
  if (!directory) {
    throw new Error(
      'useAgentThreadDirectory needs an AgentThreadDirectoryProvider',
    );
  }
  return directory;
}
