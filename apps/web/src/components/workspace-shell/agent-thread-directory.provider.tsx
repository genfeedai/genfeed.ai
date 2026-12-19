'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useAgentChatStore } from '@genfeedai/agent';
import { useResetAgentOnOrganizationChange } from '@genfeedai/agent/hooks/use-reset-agent-on-organization-change';
import { AgentThreadStatus } from '@genfeedai/contracts';
import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AgentThreadDirectory,
  AgentThreadDirectoryProviderProps,
} from '@/components/workspace-shell/props/agent-thread-directory.props';
import { useAgentThreadLinks } from '@/components/workspace-shell/use-agent-thread-links';
import { useThreadResolution } from '@/components/workspace-shell/use-thread-resolution';

const THREAD_LIST_LIMIT = 30;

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
  shouldLoadThreads,
}: AgentThreadDirectoryProviderProps) {
  const { organizationId } = useBrand();
  useResetAgentOnOrganizationChange(organizationId);
  const threads = useAgentChatStore((state) => state.threads);
  const setThreads = useAgentChatStore((state) => state.setThreads);
  const [initialThreads] = useState(threads);
  const [hasFailed, setHasFailed] = useState(false);
  const shownConversationRef = useRef<string | null>(null);
  const resolution = useThreadResolution(
    agentApiService,
    agentApiService !== null,
  );
  const { buildThreadHref } = useAgentThreadLinks(resolution.resolvedThreads);

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!shouldLoadThreads || !agentApiService || !organizationId) {
      return;
    }

    const controller = new AbortController();
    agentApiService
      .getThreads(
        { limit: THREAD_LIST_LIMIT, status: AgentThreadStatus.ACTIVE },
        controller.signal,
      )
      .then((loaded) => {
        if (!controller.signal.aborted) {
          setThreads(loaded);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setHasFailed(true);
        }
      });

    return () => controller.abort();
  }, [agentApiService, organizationId, setThreads, shouldLoadThreads]);

  const isLoading =
    threads.length === 0 && threads === initialThreads && !hasFailed;
  const directory = useMemo<AgentThreadDirectory>(
    () => ({
      agentApiService,
      buildThreadHref,
      isLoading,
      resolution,
      shownConversationRef,
    }),
    [agentApiService, buildThreadHref, isLoading, resolution],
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
