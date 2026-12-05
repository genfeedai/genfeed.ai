import { AgentAcpPermissionStack } from '@genfeedai/agent/components/AgentAcpPermissionCard';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('AgentAcpPermissionStack', () => {
  const respondPermission = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    respondPermission.mockClear();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    (
      window as unknown as { genfeedDesktop?: Record<string, unknown> }
    ).genfeedDesktop = {
      agentRuntime: {
        cancelTurn: vi.fn(),
        onEvent: vi.fn(() => vi.fn()),
        respondPermission,
        startTurn: vi.fn(),
      },
    };
  });

  afterEach(() => {
    delete (window as unknown as { genfeedDesktop?: unknown }).genfeedDesktop;
  });

  it('renders pending local ACP permission cards and sends the chosen decision to Desktop', () => {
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
    expect(
      screen.getByTestId('acp-permission-resolved-perm-1'),
    ).toHaveTextContent('Allowed once: Run ffmpeg');
  });
});
