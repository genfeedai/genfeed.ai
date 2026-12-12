// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { SelectionMark } from '@ui/primitives/selection-mark';
import { describe, expect, it } from 'vitest';

describe('SelectionMark', () => {
  it('is hidden from assistive tech, since the row carries the state', () => {
    render(<SelectionMark isChecked />);

    expect(screen.getByTestId('selection-mark')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
  });

  it('draws a check only when checked', () => {
    const { rerender } = render(<SelectionMark isChecked={false} />);
    const mark = screen.getByTestId('selection-mark');

    expect(mark.querySelector('svg')).toBeNull();
    expect(mark).toHaveClass('border-border');
    expect(mark).not.toHaveAttribute('data-checked');

    rerender(<SelectionMark isChecked />);

    expect(mark.querySelector('svg')).not.toBeNull();
    expect(mark).toHaveClass('border-primary', 'bg-primary');
    expect(mark).toHaveAttribute('data-checked', 'true');
  });

  it('draws a round mark with a dot for a single-choice row', () => {
    render(<SelectionMark isChecked shape="radio" />);
    const mark = screen.getByTestId('selection-mark');

    expect(mark).toHaveClass('rounded-full');
    expect(mark.querySelector('svg')).toBeNull();
    expect(mark.querySelector('span')).toHaveClass('bg-primary-foreground');
  });
});
