import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandAgentLayoutHost from './BrandAgentLayoutHost';

const state = vi.hoisted(() => ({
  pathname: '/acme/moonrise/agent',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
}));

vi.mock(
  '@/components/guards/organization-module/OrganizationModulePreferenceGate',
  () => ({
    default: ({
      children,
      moduleId,
    }: {
      children: ReactNode;
      moduleId: string;
    }) => <div data-gate={moduleId}>{children}</div>,
  }),
);

vi.mock('../../~/agent/AgentConversationRouteHost', () => ({
  default: ({ children }: { children: ReactNode }) => (
    <div data-testid="conversation-host">{children}</div>
  ),
}));

describe('BrandAgentLayoutHost', () => {
  beforeEach(() => {
    state.pathname = '/acme/moonrise/agent';
  });

  it('mounts the conversation host for standard Agent routes', () => {
    render(
      <BrandAgentLayoutHost>
        <span>Thread page</span>
      </BrandAgentLayoutHost>,
    );

    expect(screen.getByTestId('conversation-host')).toBeInTheDocument();
    expect(screen.getByText('Thread page')).toBeInTheDocument();
  });

  it('renders /agent/scheduled directly without mounting the conversation host', () => {
    state.pathname = '/acme/moonrise/agent/scheduled';
    render(
      <BrandAgentLayoutHost>
        <span>Scheduled Jobs</span>
      </BrandAgentLayoutHost>,
    );

    expect(screen.queryByTestId('conversation-host')).toBeNull();
    expect(screen.getByText('Scheduled Jobs')).toBeInTheDocument();
  });
});
