'use client';

import AgentDetailPage from '@app/(protected)/[orgSlug]/[brandSlug]/automation/agents/[agentId]/AgentDetailPage';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import { readRouteParam } from '@/lib/route-params';

/**
 * The prerendered route shell has no agent id yet. It shows the page-body
 * placeholder, so no request is sent and no agent is reported missing.
 */
export default function AutomationAgentDetailRoute() {
  const params = useRouteParams<{ agentId: string }>();
  const agentId = readRouteParam(params.agentId);
  if (!agentId) {
    return <WorkspacePagePending />;
  }
  return <AgentDetailPage agentId={agentId} />;
}
