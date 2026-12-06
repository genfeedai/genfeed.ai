import { AgentInlineVariationStrip } from '@genfeedai/agent/components/AgentInlineVariationStrip';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { fireEvent, render, screen } from '@testing-library/react';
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

describe('AgentInlineVariationStrip', () => {
  beforeEach(() => {
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.setState({
      activeThreadId: 'thread-1',
      messages: [
        {
          content: 'Generated variants',
          createdAt: '2026-12-05T10:00:00Z',
          id: 'm1',
          metadata: {
            uiActions: [
              {
                id: 'a1',
                title: 'Launch copy',
                tweets: ['Variant 1 copy', 'Variant 2 copy'],
                type: 'content_preview_card',
              },
            ],
          },
          role: 'assistant',
          threadId: 'thread-1',
        },
      ],
    });
  });

  it('renders an inline interactive carousel in Focus mode and switches to Board on demand', () => {
    useAgentChatStore.setState({ outputLayoutMode: 'focus' });
    render(<AgentInlineVariationStrip />);

    expect(
      screen.getByTestId('agent-inline-variation-carousel'),
    ).toBeInTheDocument();
    expect(screen.getByText('Variant 1 copy')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next variation' }));
    expect(screen.getByText('Variant 2 copy')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(useAgentChatStore.getState().outputLayoutMode).toBe('board');
  });

  it('renders compact output focus chips in Studio mode', () => {
    useAgentChatStore.setState({ outputLayoutMode: 'studio' });
    render(<AgentInlineVariationStrip />);

    expect(screen.getByTestId('agent-inline-output-chips')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Launch copy/i }));
    expect(useAgentChatStore.getState().focusedOutputId).toBe('m1:a1');
  });
});
