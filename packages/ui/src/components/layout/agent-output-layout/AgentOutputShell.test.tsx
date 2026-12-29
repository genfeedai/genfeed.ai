import { AgentOutputHostContext } from '@genfeedai/contexts/ui/agent-output-host-context';
import type { AgentOutputHostValue } from '@genfeedai/props/ui/agent-output-shell.props';
import { fireEvent, render, screen, within } from '@testing-library/react';
import AgentOutputShell from '@ui/layout/agent-output-layout/AgentOutputShell';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../apps/web/tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

function buildHost(
  overrides: Partial<AgentOutputHostValue> = {},
): AgentOutputHostValue {
  return {
    agent: <p>Shell conversation</p>,
    onNewThread: vi.fn(),
    onOpenFullPage: vi.fn(),
    threadsPanel: <p>Shell threads</p>,
    ...overrides,
  };
}

describe('AgentOutputShell', () => {
  it('renders the output alone when no route hosts the split', () => {
    render(
      <AgentOutputShell>
        <p>Board</p>
      </AgentOutputShell>,
    );

    expect(screen.getByText('Board')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-output-layout')).toBeNull();
  });

  it('hosts the shell conversation beside the output, with no tab strip', () => {
    const host = buildHost();
    render(
      <AgentOutputHostContext value={host}>
        <AgentOutputShell outputLabel="Shots">
          <p>Board</p>
        </AgentOutputShell>
      </AgentOutputHostContext>,
    );

    const agentPane = screen.getByTestId('agent-output-agent-pane');
    expect(within(agentPane).getByText('Shell conversation')).toBeVisible();
    expect(screen.getByText('Board')).toBeVisible();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);

    fireEvent.click(screen.getByTestId('agent-output-new-thread'));
    expect(host.onNewThread).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('agent-output-full-page'));
    expect(host.onOpenFullPage).toHaveBeenCalledTimes(1);
  });

  it('offers no full page while the host has none to open', () => {
    render(
      <AgentOutputHostContext value={buildHost({ onOpenFullPage: undefined })}>
        <AgentOutputShell outputLabel="Shots">
          <p>Board</p>
        </AgentOutputShell>
      </AgentOutputHostContext>,
    );

    expect(screen.getByTestId('agent-output-new-thread')).toBeVisible();
    expect(screen.queryByTestId('agent-output-full-page')).toBeNull();
  });

  it('opens Threads from the agent header and back to the output', () => {
    render(
      <AgentOutputHostContext value={buildHost()}>
        <AgentOutputShell>
          <p>Board</p>
        </AgentOutputShell>
      </AgentOutputHostContext>,
    );

    expect(screen.getByText('Shell threads')).not.toBeVisible();
    fireEvent.click(screen.getByTestId('agent-output-threads-toggle'));
    expect(screen.getByText('Shell threads')).toBeVisible();
    expect(screen.getByText('Board')).not.toBeVisible();
    fireEvent.click(screen.getByTestId('agent-output-threads-toggle'));
    expect(screen.getByText('Board')).toBeVisible();
  });

  it('shows the page agent instead and drops the master thread tools', () => {
    render(
      <AgentOutputHostContext value={buildHost()}>
        <AgentOutputShell
          agent={<p>Run agent</p>}
          agentTitle="Storyboard agent"
        >
          <p>Board</p>
        </AgentOutputShell>
      </AgentOutputHostContext>,
    );

    const agentPane = screen.getByTestId('agent-output-agent-pane');
    expect(within(agentPane).getByText('Run agent')).toBeVisible();
    expect(within(agentPane).getByText('Storyboard agent')).toBeVisible();
    expect(within(agentPane).queryByText('Shell conversation')).toBeNull();
    expect(screen.queryByTestId('agent-output-new-thread')).toBeNull();
    expect(screen.queryByTestId('agent-output-threads-toggle')).toBeNull();
    expect(screen.queryByText('Shell threads')).toBeNull();
  });
});
