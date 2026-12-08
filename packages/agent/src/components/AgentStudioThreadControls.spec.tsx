import { AgentStudioThreadControls } from '@genfeedai/agent/components/AgentStudioThreadControls';
import type { IDesktopLocalThreadLineage } from '@genfeedai/contracts/desktop';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const sampleLineage: IDesktopLocalThreadLineage = {
  activeModel: 'claude-sonnet-5-5',
  activeRuntimeKey: 'local/claude-cli',
  activeSessionId: 'sess-1',
  childDelegations: [],
  childForks: [
    {
      childThreadId: 'thread-fork-1',
      createdAt: '2026-12-08T10:05:00.000Z',
      forkId: 'fork-1',
      parentThreadId: 'thread-current',
      sourceTurnId: null,
      title: 'Alt hook angle',
    },
  ],
  parentThreadId: 'thread-parent',
  sourceTurnId: 'turn-root',
  specialistRole: null,
  threadId: 'thread-current',
};

describe('AgentStudioThreadControls', () => {
  it('renders live startup phase, parent lineage jump, and fork action', async () => {
    const onFork = vi.fn().mockResolvedValue({
      childThreadId: 'thread-fork-2',
      createdAt: '2026-12-08T10:10:00.000Z',
      forkId: 'fork-2',
      parentThreadId: 'thread-current',
      sourceTurnId: null,
      title: 'Forked thread',
    });
    const onSelectThread = vi.fn();

    render(
      <AgentStudioThreadControls
        lineage={sampleLineage}
        onFork={onFork}
        onSelectThread={onSelectThread}
        startupPhase="launching"
        threadId="thread-current"
      />,
    );

    expect(screen.getByTestId('desktop-startup-phase-badge')).toHaveTextContent(
      'Launching runtime…',
    );

    fireEvent.click(screen.getByTestId('studio-thread-parent-link'));
    expect(onSelectThread).toHaveBeenCalledWith('thread-parent');

    const forkButton = screen.getByTestId('studio-thread-fork-button');
    expect(forkButton).toHaveTextContent('Fork (1)');
    fireEvent.click(forkButton);

    await waitFor(() =>
      expect(onFork).toHaveBeenCalledWith('thread-current', undefined),
    );
    await waitFor(() =>
      expect(onSelectThread).toHaveBeenCalledWith('thread-fork-2'),
    );
  });

  it('renders nothing when idle and no studio bridge is present', () => {
    const { container } = render(
      <AgentStudioThreadControls
        lineage={null}
        startupPhase={null}
        threadId={null}
      />,
    );
    expect(container.firstChild).toBeNull();
  });
});
