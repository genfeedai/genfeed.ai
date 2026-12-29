import { AgentInlineVariationStrip } from '@genfeedai/agent/components/AgentInlineVariationStrip';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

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

  it('renders compact output chips that focus the output on the stage', () => {
    render(<AgentInlineVariationStrip />);

    expect(screen.getByTestId('agent-inline-output-chips')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-inline-variation-carousel')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Launch copy/i }));
    expect(useAgentChatStore.getState().focusedOutputId).toBe('m1:a1');
  });

  it('marks the chip whose variation is open on the stage', () => {
    const { rerender } = render(<AgentInlineVariationStrip />);
    const chip = () => screen.getByRole('button', { name: /Launch copy/i });
    expect(chip()).toHaveAttribute('aria-pressed', 'false');

    useAgentChatStore.setState({ focusedOutputId: 'm1:a1:tweet:1' });
    rerender(<AgentInlineVariationStrip />);

    expect(chip()).toHaveAttribute('aria-pressed', 'true');
  });
});
