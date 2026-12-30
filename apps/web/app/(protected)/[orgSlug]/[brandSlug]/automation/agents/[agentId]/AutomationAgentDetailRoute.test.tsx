/* @vitest-environment jsdom */

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AutomationAgentDetailRoute from './AutomationAgentDetailRoute';
import '@testing-library/jest-dom/vitest';

const route = vi.hoisted(() => ({ agentId: '' }));
const loadAgent = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useParams: () => ({ agentId: route.agentId }),
}));
vi.mock(
  '@/components/shell/workspace-frame-skeleton/WorkspacePagePending',
  () => ({ default: () => <p>Loading page</p> }),
);
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/automation/agents/[agentId]/AgentDetailPage',
  () => ({
    default: ({ agentId }: { agentId: string }) => {
      loadAgent(agentId);
      return <p>Agent {agentId}</p>;
    },
  }),
);

describe('AutomationAgentDetailRoute', () => {
  it('loads nothing for the unresolved id of the prerendered shell, then that agent', () => {
    route.agentId = '%%drp:agentId:a1b2%%';
    const { rerender } = render(<AutomationAgentDetailRoute />);

    expect(screen.getByText('Loading page')).toBeInTheDocument();
    expect(loadAgent).not.toHaveBeenCalled();

    route.agentId = 'agent-1';
    rerender(<AutomationAgentDetailRoute />);

    expect(screen.getByText('Agent agent-1')).toBeInTheDocument();
    expect(loadAgent.mock.calls).toEqual([['agent-1']]);
  });
});
