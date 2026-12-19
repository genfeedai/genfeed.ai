import { render, screen } from '@testing-library/react';
import {
  MetricCardGrid,
  type MetricCardGridProps,
} from '@ui/dashboard/MetricCardGrid';
import { describe, expect, it } from 'vitest';

function renderGrid(
  tileCount: number,
  columns: MetricCardGridProps['columns'],
): HTMLElement {
  render(
    <MetricCardGrid columns={columns}>
      {Array.from({ length: tileCount }, (_, index) => `Metric ${index}`).map(
        (label) => (
          <span key={label}>{label}</span>
        ),
      )}
    </MetricCardGrid>,
  );
  return screen.getByTestId('metric-card-grid')
    .firstElementChild as HTMLElement;
}

function columnSteps(grid: HTMLElement): number[] {
  return [...grid.className.matchAll(/grid-cols-(\d)/g)].map((match) =>
    Number(match[1]),
  );
}

describe('MetricCardGrid container density', () => {
  it.each([
    { columns: 2, steps: [1, 2], tiles: 2 },
    { columns: 3, steps: [1, 3], tiles: 3 },
    { columns: 4, steps: [1, 2, 4], tiles: 4 },
    { columns: 5, steps: [1, 3, 5], tiles: 5 },
    { columns: 6, steps: [1, 2, 3, 4, 6], tiles: 6 },
    { columns: 3, steps: [1, 2], tiles: 4 },
    { columns: 4, steps: [1, 4], tiles: 7 },
    { columns: 6, steps: [1, 4, 5], tiles: 7 },
  ] as const)(
    'never leaves one of $tiles tiles alone on a row of up to $columns',
    ({ columns, steps, tiles }) => {
      expect(columnSteps(renderGrid(tiles, columns))).toEqual(steps);
    },
  );

  it('still grows when no column count avoids a lone tile', () => {
    expect(columnSteps(renderGrid(3, 2))).toEqual([1, 2]);
  });

  it('keeps every tile at least 11rem wide and sizes by its own panel', () => {
    const gap = 0.75;
    const grid = renderGrid(12, 6);
    expect(screen.getByTestId('metric-card-grid')).toHaveClass('@container');
    expect(grid).toHaveClass('gap-3');
    expect(grid.className).not.toMatch(/(?:sm|md|lg|xl):grid-cols/);
    expect(columnSteps(grid)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const [, width, step] of grid.className.matchAll(
      /@\[(\d+)rem\]:grid-cols-(\d)/g,
    )) {
      const tileWidth =
        (Number(width) - (Number(step) - 1) * gap) / Number(step);
      expect(tileWidth).toBeGreaterThanOrEqual(11);
    }
  });
});
