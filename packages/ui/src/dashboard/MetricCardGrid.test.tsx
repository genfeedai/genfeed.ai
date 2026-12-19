import { render, screen } from '@testing-library/react';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import { describe, expect, it } from 'vitest';

function renderGrid(columns: 1 | 2 | 3 | 4 | 5 | 6): HTMLElement {
  render(
    <MetricCardGrid columns={columns}>
      <span>Metric</span>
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
  it.each([1, 2, 3, 4, 5, 6] as const)(
    'grows from one column to %s without leaving a tile alone on a row',
    (columns) => {
      const steps = columnSteps(renderGrid(columns));
      expect(steps[0]).toBe(1);
      expect(steps.at(-1)).toBe(columns);
      for (const step of steps.slice(1)) {
        expect(columns % step).not.toBe(1);
      }
    },
  );

  it('keeps every tile at least 12rem wide and sizes by its own panel', () => {
    const grid = renderGrid(6);
    expect(screen.getByTestId('metric-card-grid')).toHaveClass('@container');
    expect(grid.className).not.toMatch(/(?:sm|md|lg|xl):grid-cols/);
    for (const [, width, step] of grid.className.matchAll(
      /@\[(\d+)rem\]:grid-cols-(\d)/g,
    )) {
      expect(Number(width) / Number(step)).toBeGreaterThanOrEqual(12);
    }
  });
});
