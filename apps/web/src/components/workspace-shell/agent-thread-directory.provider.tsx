'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useAgentChatStore } from '@genfeedai/agent';
import { useResetAgentOnOrganizationChange } from '@genfeedai/agent/hooks/use-reset-agent-on-organization-change';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { usePathname } from 'next/navigation';
import { createContext, use, useMemo, useState } from 'react';
import { extractAgentConversationId } from '@/components/layouts/protected/app-protected-layout.breadcrumb';
import type {
  AgentThreadDirectory,
  AgentThreadDirectoryProviderProps,
} from '@/components/workspace-shell/props/agent-thread-directory.props';
import { useAgentThreadLinks } from '@/components/workspace-shell/use-agent-thread-links';
import { useThreadListPages } from '@/components/workspace-shell/use-thread-list-pages';
import { useThreadResolution } from '@/components/workspace-shell/use-thread-resolution';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';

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
      lastConversationHref,
      paging,
      retryLoad,
    }),
    [
      agentApiService,
      buildThreadHref,
      hasLoadFailed,
      isLoading,
      lastConversationHref,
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
