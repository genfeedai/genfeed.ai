import { AgentDesktopThreadStatus } from '@genfeedai/agent/components/AgentDesktopThreadStatus';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

describe('AgentDesktopThreadStatus', () => {
  it('says what the CLI is doing while it starts', () => {
    render(
      <AgentDesktopThreadStatus
        onOpenParent={vi.fn()}
        parentThreadId={null}
        startupPhase="launching"
      />,
    );

    expect(screen.getByTestId('desktop-startup-phase')).toHaveTextContent(
      'Launching runtime…',
    );
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('opens the conversation a fork came from', async () => {
    const onOpenParent = vi.fn();
    render(
      <AgentDesktopThreadStatus
        onOpenParent={onOpenParent}
        parentThreadId="thread-parent"
        startupPhase={null}
      />,
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Open the original conversation' }),
    );
    expect(onOpenParent).toHaveBeenCalledWith('thread-parent');
  });
});
