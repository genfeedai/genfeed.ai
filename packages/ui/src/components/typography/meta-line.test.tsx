// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MetaLine } from './meta-line';

vi.unmock('@genfeedai/helpers/formatting/cn/cn.util');

describe('MetaLine', () => {
  it('renders items as spaced spans without separator punctuation', () => {
    render(<MetaLine data-testid="line" items={['Image', 'Draft']} />);
    const line = screen.getByTestId('line');

    expect(line).toHaveClass('inline-flex', 'gap-x-2.5');
    expect(screen.getByText('Image')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(line.textContent).not.toContain('·');
  });

  it('drops empty items and keeps zero', () => {
    render(
      <MetaLine
        data-testid="line"
        items={['Image', false, null, undefined, '', '  ', 0, true]}
      />,
    );
    const line = screen.getByTestId('line');

    expect(line.children).toHaveLength(2);
    expect(line.children[0]).toHaveTextContent('Image');
    expect(line.children[1]).toHaveTextContent('0');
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
      'min-w-0',
      'overflow-hidden',
    );
    expect(line.firstElementChild).toHaveClass('truncate');
  });

  it('leaves size and colour to the parent when inline', () => {
    render(<MetaLine data-testid="line" isInline items={['a']} />);
    const line = screen.getByTestId('line');

    expect(line).toHaveClass('text-inherit');
    expect(line).not.toHaveClass('text-xs', 'text-muted-foreground');
  });
});
