import { render, screen } from '@testing-library/react';
import CardIcon from '@ui/card/icon/CardIcon';
import { Sparkles } from 'lucide-react';
import { describe, expect, it } from 'vitest';

describe('CardIcon', () => {
  it('renders an icon component with aria-hidden and optional sr-only label', () => {
    const { container } = render(<CardIcon icon={Sparkles} label="Sparkles" />);
    const svg = container.querySelector('svg');

    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveClass('size-4', 'text-primary');
    expect(screen.getByText('Sparkles')).toHaveClass('sr-only');
  });

  it('keeps default text-primary when wrapper className only sets layout or background', () => {
    const { container } = render(
      <CardIcon icon={Sparkles} className="bg-muted p-2" />,
    );
    const svg = container.querySelector('svg');

    expect(svg).toHaveClass('size-4', 'text-primary');
    expect(container.firstChild).toHaveClass('shrink-0', 'bg-muted', 'p-2');
  });

  it('inherits wrapper text color when iconClassName only changes size', () => {
    const { container } = render(
      <CardIcon
        icon={Sparkles}
        label="Sparkles"
        className="text-info"
        iconClassName="size-5"
      />,
    );

    const icon = container.querySelector('svg');

    expect(icon).toBeInTheDocument();
    expect(icon).not.toHaveClass('text-primary');
    expect(icon).toHaveClass('size-5');
  });

  it('renders an already-instantiated React element and ignores nullish icons safely', () => {
    const { container, rerender } = render(
      <CardIcon icon={<span data-testid="custom-avatar">A</span>} />,
    );
    expect(screen.getByTestId('custom-avatar')).toBeInTheDocument();

    rerender(<CardIcon icon={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders a tile with tone, size and shape that the icon inherits', () => {
    const { container } = render(
      <CardIcon icon={Sparkles} tone="primary" size="md" />,
    );

    expect(container.firstChild).toHaveClass(
      'flex',
      'size-9',
      'items-center',
      'justify-center',
      'rounded-md',
      'bg-primary/10',
      'text-primary',
    );
    expect(container.querySelector('svg')).toHaveClass('size-4');
    expect(container.querySelector('svg')).not.toHaveClass('text-primary');
  });

  it('defaults a tile to a neutral 40px box and sizes the icon to match', () => {
    const { container } = render(<CardIcon icon={Sparkles} shape="full" />);

    expect(container.firstChild).toHaveClass(
      'size-10',
      'rounded-full',
      'bg-tertiary',
      'text-foreground',
    );
    expect(container.querySelector('svg')).toHaveClass('size-5');
  });

  it.each([
    ['muted', 'bg-muted'],
    ['subtle', 'bg-foreground/5'],
    ['inverse', 'bg-foreground'],
    ['destructive', 'bg-destructive/10'],
    ['warning', 'bg-warning/10'],
    ['success', 'bg-success/10'],
    ['info', 'bg-info/10'],
  ] as const)('paints the %s tone', (tone, expected) => {
    const { container } = render(<CardIcon icon={Sparkles} tone={tone} />);

    expect(container.firstChild).toHaveClass(expected);
  });

  it('takes a border, a span element and passthrough attributes', () => {
    render(
      <CardIcon
        as="span"
        aria-label="Video"
        className="mb-4"
        data-testid="tile"
        icon="1"
        isBordered
        role="img"
        size="xl"
        tone="warning"
      />,
    );

    const tile = screen.getByTestId('tile');
    expect(tile.tagName).toBe('SPAN');
    expect(tile).toHaveClass(
      'mb-4',
      'size-12',
      'rounded-xl',
      'border',
      'border-warning/20',
    );
    expect(tile).toHaveAttribute('aria-label', 'Video');
  });
});
