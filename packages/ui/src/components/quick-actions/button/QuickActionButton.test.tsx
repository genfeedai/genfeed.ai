import '@testing-library/jest-dom/vitest';
import type { IQuickAction } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import QuickActionButton from '@ui/quick-actions/button/QuickActionButton';
import { describe, expect, it, vi } from 'vitest';

const mockAction: IQuickAction = {
  icon: <svg data-testid="action-icon" />,
  id: 'test-action',
  label: 'Test Action',
  onClick: vi.fn(),
  variant: 'primary',
};

describe('QuickActionButton', () => {
  it('invokes onClick with the action when clicked', () => {
    const onClick = vi.fn();
    render(<QuickActionButton action={mockAction} onClick={onClick} />);

    fireEvent.click(screen.getByRole('button', { name: 'Test Action' }));
    expect(onClick).toHaveBeenCalledWith(mockAction);
  });

  it('prevents interaction when disabled or loading', () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <QuickActionButton
        action={{ ...mockAction, isDisabled: true }}
        onClick={onClick}
      />,
    );

    const button = screen.getByRole('button', { name: 'Test Action' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();

    rerender(
      <QuickActionButton
        action={{ ...mockAction, isLoading: true }}
        onClick={onClick}
      />,
    );
    expect(screen.getByRole('button', { name: 'Test Action' })).toBeDisabled();
  });

  it('swaps the icon for the spinner while loading instead of rendering both', () => {
    render(
      <QuickActionButton
        action={{ ...mockAction, isLoading: true }}
        onClick={vi.fn()}
      />,
    );

    const button = screen.getByRole('button', { name: 'Test Action' });
    expect(screen.queryByTestId('action-icon')).not.toBeInTheDocument();
    expect(button.querySelectorAll('svg')).toHaveLength(1);
  });

  it('renders icon and label directly inside the button when showLabel is true', () => {
    render(
      <QuickActionButton action={mockAction} showLabel onClick={vi.fn()} />,
    );

    const button = screen.getByRole('button', { name: 'Test Action' });
    expect(screen.getByTestId('action-icon')).toBeInTheDocument();
    expect(button).toHaveTextContent('Test Action');
    expect(button.querySelector('div')).toBeNull();
  });

  it('gives an icon-only action an accessible name and centered icon sizing', () => {
    render(<QuickActionButton action={mockAction} onClick={vi.fn()} />);

    const button = screen.getByRole('button', { name: 'Test Action' });
    expect(button).toHaveClass('h-8', 'w-8', 'justify-center');
    expect(button).not.toHaveTextContent('Test Action');
  });

  it('falls back to tooltip for accessible name when label is a React element', () => {
    render(
      <QuickActionButton
        action={{
          ...mockAction,
          label: <span>Custom Node</span>,
          tooltip: 'Accessible tooltip',
        }}
        onClick={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Accessible tooltip' }),
    ).toBeInTheDocument();
  });
});
