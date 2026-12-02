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
});
