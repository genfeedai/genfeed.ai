import { AgentStudioDelegationsPanel } from '@genfeedai/agent/components/AgentStudioDelegationsPanel';
import type { IDesktopLocalDelegationRecord } from '@genfeedai/contracts/desktop';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const sampleDelegations: IDesktopLocalDelegationRecord[] = [
  {
    brief: 'Generate 3 high-contrast YouTube thumbnail variations.',
    childThreadId: 'thread-child-thumbs',
    completedAt: null,
    createdAt: '2026-12-08T10:00:00.000Z',
    model: 'claude-sonnet-5-5',
    parentThreadId: 'thread-parent',
    role: 'visual_thumbnail',
    runtimeKey: 'local/claude-cli',
    status: 'working',
    summary: null,
    taskId: 'task-1',
    title: 'YouTube Thumbnails',
    updatedAt: '2026-12-08T10:00:05.000Z',
    workflowSlug: 'youtube-thumbnail',
  },
  {
    brief: 'Draft 5 X launch hooks from brand voice.',
    childThreadId: 'thread-child-copy',
    completedAt: '2026-12-08T10:01:00.000Z',
    createdAt: '2026-12-08T10:00:00.000Z',
    model: null,
    parentThreadId: 'thread-parent',
    role: 'social_copywriter',
    runtimeKey: 'local/codex-cli',
    status: 'completed',
    summary: '5 launch hooks ready for review.',
    taskId: 'task-2',
    title: 'Launch Hooks',
    updatedAt: '2026-12-08T10:01:00.000Z',
    workflowSlug: null,
  },
];

describe('AgentStudioDelegationsPanel', () => {
  it('renders active and completed specialists, cancels active work, and opens child threads', async () => {
    const onCancel = vi.fn().mockResolvedValue(undefined);
    const onOpenThread = vi.fn();

    render(
      <AgentStudioDelegationsPanel
        delegations={sampleDelegations}
        onCancel={onCancel}
        onOpenThread={onOpenThread}
      />,
    );

    expect(
      screen.getByTestId('agent-studio-delegations-panel'),
    ).toBeInTheDocument();
    expect(screen.getByText('Specialists (2)')).toBeInTheDocument();
    expect(screen.getByText('1 active')).toBeInTheDocument();
    expect(screen.getByText('YouTube Thumbnails')).toBeInTheDocument();
    expect(
      screen.getByText('5 launch hooks ready for review.'),
    ).toBeInTheDocument();

    // Only the working specialist renders a Cancel action.
    const cancelButtons = screen.getAllByRole('button', { name: 'Cancel' });
    expect(cancelButtons).toHaveLength(1);
    fireEvent.click(cancelButtons[0]);
    await waitFor(() => expect(onCancel).toHaveBeenCalledWith('task-1'));

    const openButtons = screen.getAllByRole('button', { name: 'Open thread' });
    expect(openButtons).toHaveLength(2);
    fireEvent.click(openButtons[0]);
    expect(onOpenThread).toHaveBeenCalledWith('thread-child-thumbs');
  });

  it('renders nothing when there are no delegations', () => {
    const { container } = render(
      <AgentStudioDelegationsPanel delegations={[]} />,
    );
    expect(container.firstChild).toBeNull();
  });
});
