import { render, screen } from '@testing-library/react';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import { describe, expect, it } from 'vitest';

describe('LazyLoadingFallback', () => {
  it('renders the skeleton fallback by default', () => {
    const { container } = render(<LazyLoadingFallback />);

    expect(container.firstChild).toHaveAttribute(
      'aria-label',
      'Loading content',
    );
  });

  it('uses the spinner loader for minimal fallbacks', () => {
    const { container } = render(<LazyLoadingFallback variant="minimal" />);

    expect(container.firstChild).toHaveClass('min-h-48');
    expect(
      screen
        .getByRole('status', { name: 'Loading' })
        .querySelector('.animate-spin'),
    ).toBeInTheDocument();
  });

  it('uses the spinner loader for full-page fallbacks', () => {
    const { container } = render(<LazyLoadingFallback variant="full" />);

    expect(container.firstChild).toHaveClass('min-h-64');
    expect(
      screen
        .getByRole('status', { name: 'Loading' })
        .querySelector('.animate-spin'),
    ).toBeInTheDocument();
  });
});
