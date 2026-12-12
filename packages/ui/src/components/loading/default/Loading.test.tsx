import { ComponentSize } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import Loading from '@ui/loading/default/Loading';
import { describe, expect, it } from 'vitest';

describe('Loading', () => {
  it('renders the shared spinner, not the brand mark', () => {
    const { container } = render(<Loading />);

    const rootElement = container.firstChild as HTMLElement;
    const loader = screen.getByRole('status', { name: 'Loading' });

    expect(rootElement).toHaveClass('h-full', 'min-h-64', 'flex-1');
    expect(loader.querySelector('.animate-spin')).toBeInTheDocument();
    expect(container.querySelector('svg')).not.toBeInTheDocument();
    expect(container.querySelector('[class*="genfeed-loader"]')).toBeNull();
  });

  it('renders a partial loader with a message', () => {
    const { container } = render(
      <Loading
        className="custom-loader"
        isFullSize={false}
        message="Loading posts"
      />,
    );

    const rootElement = container.firstChild as HTMLElement;

    expect(rootElement).toHaveClass('min-h-48', 'custom-loader');
    expect(
      screen.getByRole('status', { name: 'Loading posts' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Loading posts')).toHaveClass(
      'text-muted-foreground',
    );
    expect(screen.getByText('Loading posts')).not.toHaveClass('text-white/40');
  });

  it('centres a block loader without a height of its own', () => {
    const { container } = render(<Loading className="py-16" layout="block" />);
    const rootElement = container.firstChild as HTMLElement;

    expect(rootElement).toHaveClass('justify-center', 'py-16');
    expect(rootElement.className).not.toMatch(/min-h-/);
    expect(screen.getByRole('status')).toHaveClass(
      'size-8',
      'text-muted-foreground',
    );
  });

  it('puts the spinner and message on one row when inline', () => {
    const { container } = render(
      <Loading layout="inline" message="Loading workflows" />,
    );
    const rootElement = container.firstChild as HTMLElement;
    const loader = screen.getByRole('status', { name: 'Loading workflows' });

    expect(loader).toHaveClass('size-4');
    expect(loader.parentElement).toBe(rootElement);
    expect(screen.getByText('Loading workflows').parentElement).toBe(
      rootElement,
    );
  });

  it('takes the spinner size, tone and label from props', () => {
    render(
      <Loading
        ariaLabel="Loading ingredient"
        data-testid="ingredient-loader"
        size={ComponentSize.LG}
        tone="primary"
      />,
    );

    expect(screen.getByTestId('ingredient-loader')).toContainElement(
      screen.getByRole('status', { name: 'Loading ingredient' }),
    );
    expect(screen.getByRole('status')).toHaveClass('size-6', 'text-primary');
  });
});
