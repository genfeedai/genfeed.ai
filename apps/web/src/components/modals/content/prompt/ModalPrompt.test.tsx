import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ModalPrompt from '@/components/modals/content/prompt/ModalPrompt';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

// Mock dependencies
vi.mock('@ui/modals/modal/Modal', () => ({
  default: ({
    children,
  }: import('react').ComponentProps<
    typeof import('@ui/modals/modal/Modal').default
  >) => <div data-testid="modal">{children}</div>,
}));

vi.mock('@ui/modals/actions/ModalActions', () => ({
  default: ({
    children,
  }: import('react').ComponentProps<
    typeof import('@ui/modals/actions/ModalActions').default
  >) => <div>{children}</div>,
}));

const copyToClipboard = vi.fn();

vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: () => ({
      copyToClipboard,
    }),
  },
}));

describe('ModalPrompt', () => {
  const defaultProps = {
    enhancedPrompt: 'Enhanced prompt',
    onClose: vi.fn(),
    originalPrompt: 'Original prompt',
  };

  it('renders prompt modal', () => {
    render(<ModalPrompt {...defaultProps} />);
    expect(screen.getByTestId('modal')).toBeInTheDocument();
  });

  it('displays original and enhanced prompts', () => {
    render(<ModalPrompt {...defaultProps} />);
    expect(screen.getByText('Original prompt')).toBeInTheDocument();
    expect(screen.getByText('Style')).toBeInTheDocument();
  });

  it('calls onUsePrompt when use button is clicked', async () => {
    const user = userEvent.setup();
    const onUsePrompt = vi.fn();
    render(<ModalPrompt {...defaultProps} onUsePrompt={onUsePrompt} />);
    const useButton = screen.getByText(/use prompt/i);
    await user.click(useButton);
    expect(onUsePrompt).toHaveBeenCalled();
  });

  it('copies the original prompt from its row', async () => {
    const user = userEvent.setup();
    copyToClipboard.mockResolvedValue(true);
    render(<ModalPrompt {...defaultProps} />);

    await user.click(screen.getByRole('button', { name: 'Copy prompt' }));

    expect(copyToClipboard).toHaveBeenCalledWith('Original prompt');
  });

  it('offers no copy action when there is no prompt', () => {
    render(<ModalPrompt {...defaultProps} originalPrompt={undefined} />);

    expect(screen.getByText('No prompt available.')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Copy prompt' }),
    ).not.toBeInTheDocument();
  });
});
