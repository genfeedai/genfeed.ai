import { Platform, PostRepurposeMode } from '@genfeedai/contracts';
import type { ModalProps } from '@genfeedai/props/modals/modal.props';
import { fireEvent, render, screen } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import ModalPostRepurpose from '@/components/modals/content/repurpose/ModalPostRepurpose';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/modals/modal/Modal', () => ({
  __esModule: true,
  default: ({ children, title }: ModalProps) => (
    <div data-testid="modal">
      <div>{title}</div>
      {children}
    </div>
  ),
}));

vi.mock('@ui/modals/actions/ModalActions', () => ({
  __esModule: true,
  default: ({ children }: PropsWithChildren) => (
    <div data-testid="modal-actions">{children}</div>
  ),
}));

vi.mock('@ui/primitives/button', () => ({
  __esModule: true,
  Button: ({
    label,
    children,
    onClick,
    isDisabled,
  }: PropsWithChildren<{
    label?: string;
    onClick?: () => void;
    isDisabled?: boolean;
  }>) => (
    <button type="button" onClick={onClick} disabled={isDisabled}>
      {label || children}
    </button>
  ),
  buttonVariants: () => '',
}));

vi.mock('@ui/primitives/field', () => ({
  __esModule: true,
  default: ({ children, label }: PropsWithChildren<{ label?: string }>) => (
    <div data-testid="form-control">
      <div>{label}</div>
      {children}
    </div>
  ),
}));

vi.mock('@/hooks/ui/use-modal-auto-open/use-modal-auto-open', () => ({
  __esModule: true,
  useModalAutoOpen: () => undefined,
}));

describe('ModalPostRepurpose', () => {
  const baseProps = {
    onSubmit: vi.fn().mockResolvedValue(undefined),
    source: {
      id: 'post-1',
      label: 'Launch recap',
      platform: Platform.LINKEDIN,
    },
  };

  it('renders the supported target channels without the source platform', () => {
    render(<ModalPostRepurpose {...baseProps} />);

    expect(screen.getByTestId('modal')).toBeInTheDocument();
    expect(
      screen.getByRole('radio', { name: 'X (Twitter)' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('radio', { name: 'LinkedIn' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the confirm action disabled until a channel is picked', () => {
    render(<ModalPostRepurpose {...baseProps} />);

    expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled();
  });

  it('submits the picked platform and mode', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ModalPostRepurpose {...baseProps} onSubmit={onSubmit} />);

    fireEvent.click(screen.getByRole('radio', { name: 'X (Twitter)' }));
    fireEvent.click(screen.getByRole('radio', { name: /Rewrite with AI/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));

    await vi.waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        Platform.TWITTER,
        PostRepurposeMode.AGENT,
      );
    });
  });

  it('preselects the channel a breakout notice suggests', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <ModalPostRepurpose
        onSubmit={onSubmit}
        source={{
          id: 'source-1',
          initialPlatform: Platform.LINKEDIN,
          platform: Platform.INSTAGRAM,
        }}
      />,
    );

    expect(screen.getByRole('radio', { name: 'LinkedIn' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));

    await vi.waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        Platform.LINKEDIN,
        PostRepurposeMode.DETERMINISTIC,
      );
    });
  });

  it('preselects nothing when the suggested channel is the source channel', () => {
    render(
      <ModalPostRepurpose
        {...baseProps}
        source={{ ...baseProps.source, initialPlatform: Platform.LINKEDIN }}
      />,
    );

    expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled();
  });

  it('keeps AI rewrite unavailable for a channel the agent cannot write for', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ModalPostRepurpose {...baseProps} onSubmit={onSubmit} />);

    fireEvent.click(screen.getByRole('radio', { name: 'YouTube' }));
    const agentTile = screen.getByRole('radio', { name: /Rewrite with AI/ });

    expect(agentTile).toHaveAttribute('aria-disabled', 'true');
    expect(agentTile).toHaveAccessibleDescription(
      'Not available for this channel yet.',
    );

    fireEvent.click(agentTile);
    fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));

    await vi.waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        Platform.YOUTUBE,
        PostRepurposeMode.DETERMINISTIC,
      );
    });
  });
});
