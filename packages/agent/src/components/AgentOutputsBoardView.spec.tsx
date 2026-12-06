import { AgentOutputsBoardView } from '@genfeedai/agent/components/AgentOutputsBoardView';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/agent/components/AgentMediaArtifactPreview', () => ({
  AgentMediaArtifactPreview: ({ title }: { title?: string }) => (
    <div data-testid="media-preview">{title}</div>
  ),
}));

vi.mock('@genfeedai/agent/components/AgentTextArtifactPreview', () => ({
  AgentTextArtifactPreview: ({ data }: { data: { content: string } }) => (
    <div data-testid="text-preview">{data.content}</div>
  ),
}));

describe('AgentOutputsBoardView', () => {
  beforeEach(() => {
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
  });

  it('filters variations by format, stars a winner, and seeds refinement in chat', async () => {
    const user = userEvent.setup();
    const onOutputAction = vi.fn();
    useAgentChatStore.setState({
      activeThreadId: 'thread-1',
      messages: [
        {
          content: 'Generated outputs',
          createdAt: '2026-12-05T10:00:00Z',
          id: 'm1',
          metadata: {
            uiActions: [
              {
                id: 'a1',
                images: ['https://cdn.test/a.png', 'https://cdn.test/b.png'],
                title: 'Hero visuals',
                type: 'content_preview_card',
              },
              {
                id: 'a2',
                textContent: 'Launch thread hook',
                title: 'X thread',
                type: 'content_preview_card',
              },
            ],
          },
          role: 'assistant',
          threadId: 'thread-1',
        },
      ],
    });

    render(<AgentOutputsBoardView onOutputAction={onOutputAction} />);

    expect(
      screen.getByRole('heading', { name: 'Hero visuals' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'X thread' }),
    ).toBeInTheDocument();

    // Filter to Copy only
    await user.click(screen.getByTestId('board-format-filter'));
    await user.click(screen.getByRole('option', { name: 'Copy (1)' }));
    expect(
      screen.queryByRole('heading', { name: 'Hero visuals' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'X thread' }),
    ).toBeInTheDocument();

    // Pick winner
    fireEvent.click(screen.getByRole('button', { name: 'Star variation' }));
    expect(screen.getByText('1 starred')).toBeInTheDocument();
    expect(onOutputAction).toHaveBeenCalledWith('pin', expect.any(String));

    // Seed refine in composer
    fireEvent.click(screen.getByRole('button', { name: 'Refine' }));
    expect(useAgentChatStore.getState().composerSeed?.content).toContain(
      'Refine X thread',
    );
  });
});
