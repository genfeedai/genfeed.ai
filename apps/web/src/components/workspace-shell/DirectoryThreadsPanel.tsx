'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import AgentThreadsPanel from '@/components/workspace-shell/AgentThreadsPanel';
import { useAgentThreadDirectory } from '@/components/workspace-shell/agent-thread-directory.provider';
import type { AgentThreadsPanelProps } from '@/components/workspace-shell/props/agent-threads-panel.props';

/**
 * The Threads panel over the shared thread directory. Loading, further pages
 * and the resolved threads come from there, so every list of the app's threads
 * reaches all of them.
 */
export default function DirectoryThreadsPanel(props: AgentThreadsPanelProps) {
  const { hasLoadFailed, isLoading, paging, resolution, retryLoad } =
    useAgentThreadDirectory();
  const { brands } = useBrand();
  return (
    <AgentThreadsPanel
      {...props}
      brands={brands}
      hasLoadFailed={hasLoadFailed}
      hasMoreResolved={resolution.hasMoreResolved}
      isLoading={isLoading}
      isLoadingMoreResolved={resolution.isLoadingMoreResolved}
      isLoadingResolved={resolution.isLoadingResolved}
      onLoadMoreResolved={resolution.loadMoreResolved}
      onRetryLoad={retryLoad}
      paging={paging}
      resolvedThreads={resolution.resolvedThreads}
    />
  );
}
