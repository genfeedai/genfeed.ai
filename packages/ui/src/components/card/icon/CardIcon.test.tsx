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
});
