'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import OrganizationModulePreferenceGate from '@/components/guards/organization-module/OrganizationModulePreferenceGate';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';
import AgentConversationRouteHost from '../../~/agent/AgentConversationRouteHost';

/**
 * Brand-scoped Agent layout host.
 *
 * `/agent/scheduled` renders the Scheduled Jobs surface directly under Agent
 * navigation without mounting the conversation host (whose route resolver
 * otherwise treats single segments under `/agent/*` as thread ids).
 */
export default function BrandAgentLayoutHost({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = normalizeProtectedPathname(usePathname());
  const isScheduledRoute =
    pathname === APP_ROUTES.AGENT.SCHEDULED ||
    pathname.startsWith(`${APP_ROUTES.AGENT.SCHEDULED}/`);

  return (
    <OrganizationModulePreferenceGate moduleId="agent">
      {isScheduledRoute ? (
        children
      ) : (
        <AgentConversationRouteHost>{children}</AgentConversationRouteHost>
      )}
    </OrganizationModulePreferenceGate>
  );
}
