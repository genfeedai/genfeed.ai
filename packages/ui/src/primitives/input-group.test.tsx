import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  inputGroupButtonClassName,
} from './input-group';

// Class overrides only mean something with tailwind-merge; the shared setup
// replaces `cn` with a plain join.
vi.unmock('@genfeedai/helpers/formatting/cn/cn.util');

describe('InputGroup', () => {
  it('holds an addon and buttons as segments of one control', () => {
    render(
      <InputGroup aria-label="Visibility" data-testid="group">
        <InputGroupAddon>Public</InputGroupAddon>
        <button className={inputGroupButtonClassName} type="button">
          Copy
        </button>
      </InputGroup>,
    );

    const group = screen.getByTestId('group');
    expect(group).toHaveAttribute('aria-label', 'Visibility');
    expect(group).toContainElement(screen.getByText('Public'));
    expect(group).toContainElement(
      screen.getByRole('button', { name: 'Copy' }),
    );
  });

  it('keeps its shared border when a caller adds a class', () => {
    render(<InputGroup className="w-fit" data-testid="group" />);

    const group = screen.getByTestId('group');
    expect(group).toHaveClass('w-fit');
    expect(group).toHaveClass('border');
  });

  it('fills the group with a bare input that draws no chrome', () => {
    render(
      <InputGroup>
        <InputGroupInput aria-label="Email" className="px-2.5" size="lg" />
      </InputGroup>,
    );

    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input).toHaveClass(
      'h-full',
      'flex-1',
      'border-0',
      'bg-transparent',
      'rounded-none',
      'text-base',
      'px-2.5',
    );
    expect(input).not.toHaveClass('h-10', 'bg-tertiary');
  });

  it('takes the ring off a button that sits in the group', () => {
    expect(inputGroupButtonClassName).toContain('rounded-none');
  });
});
