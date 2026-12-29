import { AgentAcpPermissionStack } from '@genfeedai/agent/components/AgentAcpPermissionCard';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import type { DesktopCliAgentPermissionOutcome } from '@genfeedai/contracts/desktop';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const RECEIPT = 'acp-permission-resolved-perm-1';
const FAILURE =
  'Your answer could not be confirmed with the local agent. Try again.';

describe('AgentAcpPermissionStack', () => {
  const respondPermission =
    vi.fn<() => Promise<DesktopCliAgentPermissionOutcome | undefined>>();

  const setBridge = (agentRuntime: Record<string, unknown>) => {
    (
      window as unknown as { genfeedDesktop?: Record<string, unknown> }
    ).genfeedDesktop = { agentRuntime };
  };

  beforeEach(() => {
    respondPermission.mockReset();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.setState({
      activeThreadId: 'thread-1',
      pendingAcpPermissions: [
        {
          commandPreview: 'ffmpeg -i demo.mp4 out.mp4',
          kind: 'execute',
          options: [
            { id: 'opt-allow', kind: 'allow_once', label: 'Allow once' },
            { id: 'opt-deny', kind: 'reject_once', label: 'Deny' },
          ],
          requestId: 'perm-1',
          threadId: 'thread-1',
          title: 'Run ffmpeg',
          turnId: 'turn-1',
        },
      ],
    });
    setBridge({
      cancelTurn: vi.fn(),
      onEvent: vi.fn(() => vi.fn()),
      respondPermission,
      startTurn: vi.fn(),
    });
  });

  afterEach(() => {
    delete (window as unknown as { genfeedDesktop?: unknown }).genfeedDesktop;
  });

  it('shows the receipt only after Desktop confirms the decision', async () => {
    const answer = Promise.withResolvers<DesktopCliAgentPermissionOutcome>();
    respondPermission.mockReturnValue(answer.promise);
    render(<AgentAcpPermissionStack />);

    expect(screen.getByText('Allow local command?')).toBeInTheDocument();
    expect(screen.getByText('ffmpeg -i demo.mp4 out.mp4')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));

    expect(respondPermission).toHaveBeenCalledWith({
      decision: 'allow-once',
      optionId: 'opt-allow',
      requestId: 'perm-1',
      turnId: 'turn-1',
    });
    expect(screen.queryByTestId(RECEIPT)).not.toBeInTheDocument();
    for (const button of screen.getAllByRole('button')) {
      expect(button).toBeDisabled();
    }

    answer.resolve('allowed-once');
    expect(await screen.findByTestId(RECEIPT)).toHaveTextContent(
      'Allowed once: Run ffmpeg',
    );
  });

  it.each([
    ['Allow once', 'allowed-once', 'Allowed once: Run ffmpeg'],
    ['Decline', 'denied', 'Declined: Run ffmpeg'],
  ] as const)(
    'keeps the request open when "%s" does not reach Desktop, then accepts a retry',
    async (name, outcome, receipt) => {
      respondPermission.mockRejectedValueOnce(new Error('IPC closed'));
      render(<AgentAcpPermissionStack />);

      fireEvent.click(screen.getByRole('button', { name }));

      expect(await screen.findByText(FAILURE)).toBeInTheDocument();
      expect(screen.queryByTestId(RECEIPT)).not.toBeInTheDocument();

      respondPermission.mockResolvedValueOnce(outcome);
      fireEvent.click(screen.getByRole('button', { name }));

      expect(await screen.findByTestId(RECEIPT)).toHaveTextContent(receipt);
      expect(screen.queryByText(FAILURE)).not.toBeInTheDocument();
    },
  );

  it('shows no receipt when Desktop cannot take an answer', async () => {
    setBridge({});
    render(<AgentAcpPermissionStack />);

    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));

    expect(await screen.findByText(FAILURE)).toBeInTheDocument();
    expect(screen.queryByTestId(RECEIPT)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeEnabled();
  });

  it.each([
    ['allowed-workspace', 'Allowed in workspace: Run ffmpeg'],
    ['allowed-once', 'Allowed once: Run ffmpeg'],
    ['cancelled', 'Not allowed: Run ffmpeg'],
    ['expired', 'No longer waiting: Run ffmpeg'],
    // A Desktop build that does not report the outcome.
    [undefined, 'No longer waiting: Run ffmpeg'],
  ] as const)(
    'reports the outcome %s after "Always in workspace"',
    async (outcome, receipt) => {
      respondPermission.mockResolvedValue(outcome);
      render(<AgentAcpPermissionStack />);

      fireEvent.click(
        screen.getByRole('button', { name: 'Always in workspace' }),
      );

      await waitFor(() =>
        expect(screen.getByTestId(RECEIPT)).toHaveTextContent(receipt),
      );
    },
  );

  it('asks about every browser action again: there is no standing permission', () => {
    const [permission] = useAgentChatStore.getState().pendingAcpPermissions;
    useAgentChatStore.setState({
      pendingAcpPermissions: [
        {
          ...permission,
          commandPreview: 'We ship on Friday.',
          kind: 'browser',
          title: 'Click "Post" on x.com',
        },
      ],
    });
    render(<AgentAcpPermissionStack />);

    expect(screen.getByText('Allow this in the browser?')).toBeInTheDocument();
    expect(screen.getByText('We ship on Friday.')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Always in workspace' }),
    ).not.toBeInTheDocument();
  });
});
