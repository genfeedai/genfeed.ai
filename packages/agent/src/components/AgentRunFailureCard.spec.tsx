import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { copyToClipboard } = vi.hoisted(() => ({
  copyToClipboard: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: () => ({ copyToClipboard }),
  },
}));

const { openModal } = vi.hoisted(() => ({ openModal: vi.fn() }));

vi.mock('@genfeedai/helpers/ui/modal/modal.helper', () => ({ openModal }));

vi.mock('@ui/primitives/button', () => ({
  Button: function MockButton(props: {
    'aria-label'?: string;
    ariaLabel?: string;
    children?: ReactNode;
    icon?: ReactNode;
    onClick?: () => void;
  }) {
    return (
      <button
        type="button"
        aria-label={props.ariaLabel ?? props['aria-label']}
        onClick={props.onClick}
      >
        {props.icon}
        {props.children}
      </button>
    );
  },
}));

import {
  AgentRunFailureCard,
  buildAgentRunFailureCopyText,
} from './AgentRunFailureCard';

describe('AgentRunFailureCard', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('copies a full diagnostic payload including the raw error', async () => {
    copyToClipboard.mockClear();

    const raw =
      'Invalid `prisma.post.create()` invocation:\nUnknown argument `visibility`.';

    render(<AgentRunFailureCard error={raw} onRetry={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy error' }));

    await waitFor(() => {
      expect(copyToClipboard).toHaveBeenCalled();
    });
    const copied = copyToClipboard.mock.calls[0]?.[0] as string;
    expect(copied).toContain('## Agent run failure');
    expect(copied).toContain('Data save failed');
    expect(copied).toContain('Unknown argument `visibility`');
    expect(copied).toContain('### Raw error');
  });

  it('buildAgentRunFailureCopyText includes title and recovery', () => {
    const text = buildAgentRunFailureCopyText('Failed to fetch');
    expect(text).toContain('Connection interrupted');
    expect(text).toContain('Failed to fetch');
  });

  it('uses a compact solid surface instead of a translucent destructive fill', () => {
    render(<AgentRunFailureCard error="Failed to fetch" />);

    const card = screen.getByRole('alert');
    expect(card).toHaveClass('max-w-2xl');
    expect(card).toHaveClass('bg-card');
    expect(card).toHaveClass('shadow-border');
    expect(card).not.toHaveClass('bg-destructive/10');
  });

  it('offers retry for a transient failure', () => {
    render(<AgentRunFailureCard error="status code 503" onRetry={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('sends an out-of-credits run to the credits prompt', () => {
    render(
      <AgentRunFailureCard error="Insufficient credits: 10 required, 0 available" />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Get more usage' }));

    expect(openModal).toHaveBeenCalledWith('modal-credits-required');
  });

  it('does not offer credits for unrelated failures', () => {
    render(<AgentRunFailureCard error="status code 503" />);

    expect(screen.queryByRole('button', { name: 'Get more usage' })).toBeNull();
  });

  it('does not offer an unsafe retry for a terminal configuration failure', () => {
    render(
      <AgentRunFailureCard
        error="Provider authentication failed"
        onRetry={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});
