'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useAgentChatStore } from '@genfeedai/agent';
import { useResetAgentOnOrganizationChange } from '@genfeedai/agent/hooks/use-reset-agent-on-organization-change';
import { createContext, use, useMemo } from 'react';
import type {
  AgentThreadDirectory,
  AgentThreadDirectoryProviderProps,
} from '@/components/workspace-shell/props/agent-thread-directory.props';
import { useAgentThreadLinks } from '@/components/workspace-shell/use-agent-thread-links';
import { useThreadListPages } from '@/components/workspace-shell/use-thread-list-pages';
import { useThreadResolution } from '@/components/workspace-shell/use-thread-resolution';

const AgentThreadDirectoryContext = createContext<AgentThreadDirectory | null>(
  null,
);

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
  const resolution = useThreadResolution(
    agentApiService,
    organizationId || null,
  );
  const { buildThreadHref } = useAgentThreadLinks(resolution.resolvedThreads);

  const { hasLoadFailed, isLoadingFirstPage, paging, retryLoad } =
    useThreadListPages(agentApiService, organizationId);
  const isLoading =
    threads.length === 0 && !hasLoadFailed && isLoadingFirstPage;
  const directory = useMemo<AgentThreadDirectory>(
    () => ({
      agentApiService,
      buildThreadHref,
      hasLoadFailed,
      isLoading,
      resolution,
      paging,
      retryLoad,
    }),
    [
      agentApiService,
      buildThreadHref,
      hasLoadFailed,
      isLoading,
      paging,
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
