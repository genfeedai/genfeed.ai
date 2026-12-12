// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { ColorSwatch } from '@ui/primitives/color-swatch';
import { describe, expect, it } from 'vitest';

function swatch(container: HTMLElement): HTMLElement {
  return container.firstElementChild as HTMLElement;
}

describe('ColorSwatch', () => {
  it('fills with the color and is decorative by default', () => {
    const { container } = render(<ColorSwatch color="#2563eb" />);

    expect(swatch(container)).toHaveStyle({ backgroundColor: '#2563eb' });
    expect(swatch(container)).toHaveAttribute('aria-hidden', 'true');
    expect(swatch(container)).toHaveClass('size-3', 'rounded-full');
  });

  it('is an image when it has a name', () => {
    render(<ColorSwatch aria-label="Primary" color="#2563eb" />);

    expect(screen.getByRole('img', { name: 'Primary' })).not.toHaveAttribute(
      'aria-hidden',
    );
  });

  it('takes a size and a shape', () => {
    const { container } = render(
      <ColorSwatch color="red" shape="rounded" size="xl" />,
    );

    expect(swatch(container)).toHaveClass('size-6', 'rounded-sm');
  });

  it('draws a border or a ring on request', () => {
    const { container } = render(
      <ColorSwatch color="red" isBordered isRinged />,
    );

    expect(swatch(container)).toHaveClass('border', 'ring-2');
  });

  it('keeps the caller layout, position and data attributes', () => {
    const { container } = render(
      <ColorSwatch
        className="absolute"
        color="red"
        data-dot="a"
        style={{ left: '10%' }}
      />,
    );

    expect(swatch(container)).toHaveClass('absolute');
    expect(swatch(container)).toHaveAttribute('data-dot', 'a');
    expect(swatch(container)).toHaveStyle({
      backgroundColor: 'rgb(255, 0, 0)',
      left: '10%',
    });
  });
});
