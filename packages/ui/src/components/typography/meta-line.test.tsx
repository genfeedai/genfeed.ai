// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MetaLine } from './meta-line';

vi.unmock('@genfeedai/helpers/formatting/cn/cn.util');

describe('MetaLine', () => {
  it('joins items with a dot', () => {
    render(<MetaLine data-testid="line" items={['Image', 'Draft']} />);

    expect(screen.getByTestId('line')).toHaveTextContent('Image · Draft', {
      normalizeWhitespace: false,
    });
  });

  it('drops empty items and keeps zero', () => {
    render(
      <MetaLine
        data-testid="line"
        items={['Image', false, null, undefined, '', '  ', 0, true]}
      />,
    );

    expect(screen.getByTestId('line').textContent).toBe('Image · 0');
  });

  it('hides the separator from screen readers', () => {
    render(<MetaLine items={['a', 'b']} />);

    expect(screen.getByText('·')).toHaveAttribute('aria-hidden', 'true');
  });

  it('renders nothing when every item is empty', () => {
    const { container } = render(<MetaLine items={[false, '']} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('owns muted extra-small type on a span', () => {
    render(<MetaLine data-testid="line" items={['a']} />);
    const line = screen.getByTestId('line');

    expect(line.tagName).toBe('SPAN');
    expect(line).toHaveClass('text-xs', 'text-muted-foreground');
    expect(line).not.toHaveClass('truncate', 'font-normal');
  });

  it('takes an element, size, tone and truncation', () => {
    render(
      <MetaLine
        as="p"
        className="mt-1"
        color="default"
        data-testid="line"
        isTruncated
        items={['a']}
        size="2xs"
      />,
    );
    const line = screen.getByTestId('line');

    expect(line.tagName).toBe('P');
    expect(line).toHaveClass(
      'text-2xs',
      'text-foreground',
      'mt-1',
      'block',
      'min-w-0',
      'truncate',
    );
  });

  it('leaves size and colour to the parent when inline', () => {
    render(<MetaLine data-testid="line" isInline items={['a']} />);
    const line = screen.getByTestId('line');

    expect(line).toHaveClass('text-inherit');
    expect(line).not.toHaveClass('text-xs', 'text-muted-foreground');
  });
});
