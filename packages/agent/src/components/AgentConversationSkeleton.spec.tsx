import { AgentConversationSkeleton } from '@genfeedai/agent/components/AgentConversationSkeleton';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

describe('AgentConversationSkeleton', () => {
  it('places the placeholder bar in the conversation track, in flow under the transcript', () => {
    render(<AgentConversationSkeleton />);

    const bar = screen.getByTestId('prompt-bar-composer');
    const footer = bar.closest('[data-layout-mode]');

    expect(footer).toHaveAttribute('data-layout-mode', 'inflow');
    expect(footer).toHaveClass('mx-auto', 'max-w-3xl', 'px-3', 'pb-3');
    expect(footer).not.toHaveClass('absolute');
    expect(footer).not.toHaveClass('fixed');
  });

  it('shows the thread title instead of a placeholder when it is known', () => {
    render(<AgentConversationSkeleton title="Weekly plan" />);

    expect(screen.getByText('Weekly plan')).toBeInTheDocument();
  });
});
