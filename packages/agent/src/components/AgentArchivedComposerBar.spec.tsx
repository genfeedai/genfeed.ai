import { AgentApiRequestError } from '@genfeedai/agent/services/agent-api-error';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentArchivedComposerBar } from './AgentArchivedComposerBar';

const composerShellMock = vi.hoisted(() => vi.fn());

vi.mock('@genfeedai/agent/components/ConversationComposerShellContext', () => ({
  useConversationComposerShell: () => composerShellMock(),
}));

vi.mock('@ui/layout/prompt-bar-container/PromptBarContainer', () => ({
  default: function MockPromptBarContainer(props: {
    children?: React.ReactNode;
    layoutMode?: string;
  }) {
    return (
      <div
        data-layout-mode={props.layoutMode}
        data-testid="prompt-bar-container"
      >
        {props.children}
      </div>
    );
  },
}));

vi.mock('@ui/primitives/button', () => ({
  Button: function MockButton(props: {
    ariaLabel?: string;
    isDisabled?: boolean;
    isLoading?: boolean;
    label?: string;
    onClick?: () => void;
  }) {
    return (
      <button
        type="button"
        aria-label={props.ariaLabel}
        disabled={props.isDisabled || props.isLoading}
        onClick={props.onClick}
      >
        {props.label}
      </button>
    );
  },
}));

describe('AgentArchivedComposerBar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    composerShellMock.mockReturnValue(null);
  });

  it('renders the archive notice and unarchive control', () => {
    render(
      <AgentArchivedComposerBar
        message="This thread is archived."
        onUnarchive={vi.fn()}
      />,
    );

    expect(screen.getByText('This thread is archived.')).toBeInTheDocument();
    expect(screen.getByTestId('agent-archived-composer-bar')).toHaveAttribute(
      'data-prompt-bar-composer',
    );
    expect(
      screen.getByRole('button', { name: 'Unarchive thread' }),
    ).toBeInTheDocument();
  });

  it('takes its own height as the footer of a full-page thread', () => {
    composerShellMock.mockReturnValue({
      placement: 'surface',
      portalTarget: null,
    });
    render(<AgentArchivedComposerBar layoutMode="surface-fixed" />);

    expect(
      screen
        .getByTestId('agent-archived-composer-bar')
        .closest('[data-layout-mode]'),
    ).toHaveAttribute('data-layout-mode', 'inflow');
  });

  it('shows only the notice when there is nothing to unarchive', () => {
    render(<AgentArchivedComposerBar message="Ask Ana for access." />);

    expect(screen.getByText('Ask Ana for access.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('calls onUnarchive when the button is pressed', async () => {
    const onUnarchive = vi.fn().mockResolvedValue(undefined);

    render(<AgentArchivedComposerBar onUnarchive={onUnarchive} />);

    fireEvent.click(screen.getByRole('button', { name: 'Unarchive thread' }));

    await waitFor(() => {
      expect(onUnarchive).toHaveBeenCalledOnce();
    });
  });

  it('surfaces an error when unarchive fails', async () => {
    const onUnarchive = vi.fn().mockRejectedValue(new Error('boom'));

    render(<AgentArchivedComposerBar onUnarchive={onUnarchive} />);

    fireEvent.click(screen.getByRole('button', { name: 'Unarchive thread' }));

    expect(
      await screen.findByText('Could not unarchive this thread. Try again.'),
    ).toBeInTheDocument();
  });
  it('shows missing-thread recovery when deletion wins an unarchive update', async () => {
    const onUnarchive = vi
      .fn()
      .mockRejectedValue(
        new AgentApiRequestError({ message: 'Thread not found', status: 404 }),
      );
    render(<AgentArchivedComposerBar onUnarchive={onUnarchive} />);
    fireEvent.click(screen.getByRole('button', { name: 'Unarchive thread' }));
    expect(
      (
        await screen.findByText(
          'This thread is no longer available. Your draft is kept. Choose another conversation or start a new one when you are ready.',
        )
      ).closest('[role="alert"]'),
    ).toBeInTheDocument();
    expect(onUnarchive).toHaveBeenCalledTimes(1);
  });
});
