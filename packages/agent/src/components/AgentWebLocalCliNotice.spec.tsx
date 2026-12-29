import { AgentWebLocalCliNotice } from '@genfeedai/agent/components/AgentWebLocalCliNotice';
import { getDesktopCliRuntimeOption } from '@genfeedai/agent/utils/agent-runtime-options.util';
import type { IAgentThreadComputer } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const computer = {
  createdAt: '2026-12-01T00:00:00.000Z',
  id: 'device-1',
  isOnline: true,
  isRemoteControlOn: true,
  lastSeenAt: '2026-12-23T00:00:00.000Z',
  name: 'Mac',
};
const renderNotice = (threadComputer: IAgentThreadComputer | null) =>
  render(
    <AgentWebLocalCliNotice
      onSwitchToHosted={vi.fn()}
      runtime={getDesktopCliRuntimeOption('local/claude-cli')}
      threadComputer={threadComputer}
      threadId="thread-1"
    />,
  );
const HINT = /To send from here, turn on/;

describe('AgentWebLocalCliNotice', () => {
  it('says where messages go when the computer takes them', () => {
    renderNotice({ computer, permissionRequests: [] });

    screen.getByText('Messages go to Claude Code on your computer');
    screen.getByText(/runs them on “Mac”/);
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it('says that the computer is offline', () => {
    renderNotice({
      computer: { ...computer, isOnline: false },
      permissionRequests: [],
    });

    screen.getByText('Your computer is offline');
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it('says where to turn messages on while they are off', () => {
    renderNotice({
      computer: { ...computer, isRemoteControlOn: false },
      permissionRequests: [],
    });

    screen.getByText(HINT);
  });

  it('promises nothing for an unknown computer', () => {
    renderNotice(null);

    expect(screen.queryByText(/Messages go to/)).toBeNull();
    expect(screen.queryByText(HINT)).toBeNull();
    screen.getByRole('button', { name: /cloud|Genfeed/i });
  });
});
