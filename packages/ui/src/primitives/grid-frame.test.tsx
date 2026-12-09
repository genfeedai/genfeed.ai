// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { describe, expect, it } from 'vitest';

function getCrosshairs(container: HTMLElement) {
  return container.querySelectorAll('[data-slot="grid-frame-crosshair"]');
}

describe('GridFrame', () => {
  it('renders a bordered plane with four decorative corner crosshairs', () => {
    const { container } = render(
      <GridFrame data-testid="frame">
        <GridFrameRow>
          <GridFrameCell>Cell</GridFrameCell>
        </GridFrameRow>
      </GridFrame>,
    );

    const frame = screen.getByTestId('frame');
    expect(frame.tagName).toBe('DIV');
    expect(frame).toHaveClass(
      'relative',
      'border',
      'border-border',
      'bg-background',
    );

    const crosshairs = getCrosshairs(container);
    expect(crosshairs).toHaveLength(4);
    for (const crosshair of crosshairs) {
      expect(crosshair).toHaveAttribute('aria-hidden', 'true');
      expect(crosshair).toHaveAttribute('width', '9');
      expect(crosshair).toHaveAttribute('height', '9');
      // Hidden on phones so the overhang never widens a 375px viewport.
      expect(crosshair).toHaveClass('hidden', 'sm:block', 'text-border-strong');
    }
  });

  it('renders crosshairs after the rows so the first row keeps first:border-t-0', () => {
    render(
      <GridFrame data-testid="frame">
        <GridFrameRow>
          <GridFrameCell>Cell</GridFrameCell>
        </GridFrameRow>
      </GridFrame>,
    );

    const firstChild = screen.getByTestId('frame').firstElementChild;
    expect(firstChild).toHaveAttribute('data-slot', 'grid-frame-row');
  });

  it('omits crosshairs when showCrosshairs is false', () => {
    const { container } = render(
      <GridFrame showCrosshairs={false}>content</GridFrame>,
    );

    expect(getCrosshairs(container)).toHaveLength(0);
  });

  it('supports a semantic root element', () => {
    render(
      <GridFrame as="section" data-testid="frame">
        content
      </GridFrame>,
    );

    expect(screen.getByTestId('frame').tagName).toBe('SECTION');
  });
});

describe('GridFrameRow', () => {
  it('draws a top rule between rows and stacks to one column by default', () => {
    render(
      <GridFrameRow data-testid="grid">
        <GridFrameCell>Cell</GridFrameCell>
      </GridFrameRow>,
    );

    const grid = screen.getByTestId('grid');
    const row = grid.parentElement;

    expect(row).toHaveClass(
      'overflow-hidden',
      'border-t',
      'border-border',
      'first:border-t-0',
    );
    expect(grid).toHaveClass('grid', 'grid-cols-1', '-mb-px', '-mr-px');
    expect(grid.className).not.toContain('gap-px');
  });

  it.each([
    [2, ['sm:grid-cols-2']],
    [3, ['sm:grid-cols-2', 'lg:grid-cols-3']],
    [4, ['sm:grid-cols-2', 'lg:grid-cols-4']],
  ] as const)(
    'maps columns=%i to responsive grid classes',
    (columns, classes) => {
      render(
        <GridFrameRow columns={columns} data-testid="grid">
          <GridFrameCell>Cell</GridFrameCell>
        </GridFrameRow>,
      );

      expect(screen.getByTestId('grid')).toHaveClass('grid-cols-1', ...classes);
    },
  );

  it('renders a list when as="ul"', () => {
    render(
      <GridFrameRow as="ul" data-testid="grid">
        <GridFrameCell as="li">Item</GridFrameCell>
      </GridFrameRow>,
    );

    expect(screen.getByTestId('grid').tagName).toBe('UL');
    expect(screen.getByText('Item').tagName).toBe('LI');
  });
});

describe('GridFrameCell', () => {
  it('is a flat plane with md padding and 1px trailing rules by default', () => {
    render(<GridFrameCell>Cell</GridFrameCell>);

    const cell = screen.getByText('Cell');
    expect(cell.tagName).toBe('DIV');
    expect(cell).toHaveClass(
      'bg-background',
      'min-w-0',
      'p-6',
      'border-b',
      'border-r',
      'border-border',
    );
    expect(cell.className).not.toContain('hover:bg-card');
    expect(cell.className).not.toContain('rounded');
  });

  it.each([
    ['none', 'p-0'],
    ['sm', 'p-4'],
    ['md', 'p-6'],
    ['lg', 'p-8'],
  ] as const)('maps padding=%s to %s', (padding, className) => {
    render(<GridFrameCell padding={padding}>Cell</GridFrameCell>);

    expect(screen.getByText('Cell')).toHaveClass(className);
  });

  it('adds a quiet hover fill when interactive', () => {
    render(<GridFrameCell isInteractive>Cell</GridFrameCell>);

    expect(screen.getByText('Cell')).toHaveClass(
      'transition-colors',
      'duration-150',
      'hover:bg-card',
    );
  });

  it('supports article and section elements', () => {
    render(
      <>
        <GridFrameCell as="article">Article</GridFrameCell>
        <GridFrameCell as="section">Section</GridFrameCell>
      </>,
    );

    expect(screen.getByText('Article').tagName).toBe('ARTICLE');
    expect(screen.getByText('Section').tagName).toBe('SECTION');
  });
});
