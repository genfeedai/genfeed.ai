// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { Textarea } from '@ui/primitives/textarea';
import { describe, expect, it, vi } from 'vitest';

// Class overrides only mean something with tailwind-merge; the shared setup
// replaces `cn` with a plain join.
vi.unmock('@genfeedai/helpers/formatting/cn/cn.util');

describe('Textarea size and variant', () => {
  it('keeps the bordered field by default', () => {
    render(<Textarea aria-label="Default" />);

    const textarea = screen.getByRole('textbox', { name: 'Default' });
    expect(textarea).toHaveClass(
      'px-3',
      'text-base',
      'md:text-sm',
      'border',
      'rounded-md',
    );
    expect(textarea).not.toHaveAttribute('variant');
  });

  it('applies sm and bare to a plain textarea', () => {
    render(<Textarea aria-label="Bare" size="sm" variant="bare" />);

    const textarea = screen.getByRole('textbox', { name: 'Bare' });
    expect(textarea).toHaveClass(
      'px-2',
      'text-base',
      'md:text-xs',
      'border-0',
      'bg-transparent',
      'rounded-none',
    );
    expect(textarea).not.toHaveClass('bg-tertiary', 'md:text-sm');
  });
});
