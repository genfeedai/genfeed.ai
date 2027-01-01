import '@testing-library/jest-dom/vitest';
import type { IAgentWakeTarget } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentWakeSection from './agent-wake-section';

const agent = vi.hoisted(() => ({
  notices: [] as string[],
  saved: [] as { key: string; url: string }[],
  target: null as IAgentWakeTarget | null,
  testError: null as Error | null,
}));

const service = vi.hoisted(() => ({
  find: async () => agent.target,
  remove: async () => {
    agent.target = null;
  },
  save: async (input: { key: string; url: string }) => {
    agent.saved.push(input);
    agent.target = { host: new URL(input.url).hostname } as IAgentWakeTarget;
  },
  test: async () => {
    if (!agent.testError || !agent.target) return;
    agent.target = { ...agent.target, lastError: agent.testError.message };
    throw agent.testError;
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ isReady: true, organizationId: 'org-1' }),
}));
vi.mock('@hooks/auth/use-authed-query/use-authed-query', async () => {
  const { useQuery } = await import('@tanstack/react-query');
  return {
    useAuthedQuery: ({ queryKey }: { queryKey: string[] }) =>
      useQuery({ queryFn: () => service.find(), queryKey }),
  };
});
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => service,
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string) => agent.notices.push(message),
      success: (message: string) => agent.notices.push(message),
    }),
  },
}));

const renderSection = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentWakeSection />
    </QueryClientProvider>,
  );

describe('AgentWakeSection', () => {
  beforeEach(() => {
    agent.notices = [];
    agent.saved = [];
    agent.target = null;
    agent.testError = null;
  });

  it('connects an agent, then shows its host and clears the secrets', async () => {
    renderSection();
    const link = screen.getByLabelText('Private link');
    const key = screen.getByLabelText('Key');
    expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled();

    await userEvent.type(link, ' https://agent.example.com/hook ');
    await userEvent.type(key, 'secret');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(await screen.findByText('agent.example.com')).toBeInTheDocument();
    expect(agent.saved).toEqual([
      { key: 'secret', url: 'https://agent.example.com/hook' },
    ]);
    expect(link).toHaveValue('');
    expect(key).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Replace' })).toBeDisabled();
  });

  it('says why a test did not reach the agent', async () => {
    agent.target = { host: 'agent.example.com' } as IAgentWakeTarget;
    agent.testError = new Error('The agent answered with status 401');
    renderSection();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Send test' }),
    );
    expect(await screen.findByText('Not reached')).toBeInTheDocument();
    expect(
      screen.getByText('The agent answered with status 401'),
    ).toBeInTheDocument();
    expect(agent.notices).toEqual([
      'Your agent did not accept the test. Check the link and the key.',
    ]);
  });

  it('disconnects the agent', async () => {
    agent.target = { host: 'agent.example.com' } as IAgentWakeTarget;
    renderSection();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Disconnect' }),
    );
    await waitFor(() =>
      expect(screen.queryByText('agent.example.com')).toBeNull(),
    );
  });
});
