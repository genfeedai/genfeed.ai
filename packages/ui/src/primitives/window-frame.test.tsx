// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { WindowFrame } from '@ui/primitives/window-frame';
import { describe, expect, it } from 'vitest';

function getSlot(container: HTMLElement, slot: string) {
  return container.querySelector(`[data-slot="${slot}"]`);
}

describe('WindowFrame', () => {
  it('wraps the body in a card surface with a chrome bar', () => {
    const { container } = render(
      <WindowFrame label="app.genfeed.ai/studio">
        <p>Studio canvas</p>
      </WindowFrame>,
    );

    expect(container.firstElementChild?.tagName).toBe('FIGURE');

    const surface = getSlot(container, 'window-frame-surface');
    expect(surface).toHaveClass(
      'relative',
      'rounded-card',
      'shadow-border',
      'bg-card',
      'overflow-hidden',
    );
    expect(surface).not.toHaveClass('rounded-2xl');

    const chrome = getSlot(container, 'window-frame-chrome');
    expect(chrome).toHaveClass(
      'h-8',
      'bg-gray-100',
      'border-b',
      'border-border',
      'px-3',
      'flex',
      'items-center',
      'justify-between',
      'gap-3',
    );

    const label = screen.getByText('app.genfeed.ai/studio');
    expect(label).toHaveClass(
      'font-mono',
      'text-2xs',
      'text-gray-800',
      'truncate',
    );

    const body = getSlot(container, 'window-frame-body');
    expect(body).toHaveClass('relative');
    expect(body).toContainElement(screen.getByText('Studio canvas'));
  });

  it('renders three decorative window dots', () => {
    const { container } = render(<WindowFrame>body</WindowFrame>);

    const dots = getSlot(container, 'window-frame-dots');
    expect(dots).toHaveAttribute('aria-hidden', 'true');
    expect(dots?.children).toHaveLength(3);
    for (const dot of Array.from(dots?.children ?? [])) {
      expect(dot).toHaveClass('size-2', 'rounded-full', 'bg-gray-500');
    }
  });

  it('rounds the surface further for a monument window', () => {
    const { container } = render(<WindowFrame isMonument>body</WindowFrame>);

    expect(getSlot(container, 'window-frame-surface')).toHaveClass(
      'rounded-2xl',
    );
  });

  it('renders the trailing slot and a figcaption', () => {
    render(
      <WindowFrame caption="The studio canvas" trailing={<span>Live</span>}>
        body
      </WindowFrame>,
    );

    expect(screen.getByText('Live')).toBeInTheDocument();

    const caption = screen.getByText('The studio canvas');
    expect(caption.tagName).toBe('FIGCAPTION');
    expect(caption).toHaveClass('mt-3', 'text-sm', 'text-muted-foreground');
  });

  it('omits the label and caption when not provided', () => {
    const { container } = render(<WindowFrame>body</WindowFrame>);

    expect(container.querySelector('figcaption')).toBeNull();
    expect(container.querySelector('.font-mono')).toBeNull();
  });

  it('applies bodyClassName to the content area', () => {
    const { container } = render(
      <WindowFrame bodyClassName="aspect-video">body</WindowFrame>,
    );

    expect(getSlot(container, 'window-frame-body')).toHaveClass(
      'relative',
      'aspect-video',
    );
  });
});
