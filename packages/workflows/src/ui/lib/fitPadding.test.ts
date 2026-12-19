import { type FitViewOptions, getViewportForBounds } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { FIT_PADDING, getCanvasFitViewOptions } from './fitPadding';

const CANVAS = { height: 800, width: 1000 };
const GRAPH = { height: 2000, width: 2000, x: 0, y: 0 };

function getMargins(
  padding: NonNullable<FitViewOptions['padding']>,
  graph = GRAPH,
) {
  const { x, y, zoom } = getViewportForBounds(
    graph,
    CANVAS.width,
    CANVAS.height,
    0.01,
    4,
    padding,
  );
  return {
    bottom: CANVAS.height - (y + graph.height * zoom),
    left: x,
    right: CANVAS.width - (x + graph.width * zoom),
    top: y,
  };
}

describe('fit padding', () => {
  it.each(Object.entries(FIT_PADDING))(
    'leaves space on every side of the fitted nodes for %s',
    (_name, padding) => {
      const margins = getMargins(padding);

      for (const margin of Object.values(margins)) {
        expect(margin).toBeGreaterThanOrEqual(39);
      }
    },
  );

  it('keeps a wide graph off the left and right canvas edges', () => {
    const { left, right } = getMargins(
      getCanvasFitViewOptions(true, true).padding ?? 0,
      { height: 100, width: 4000, x: 0, y: 0 },
    );

    expect(left).toBeGreaterThanOrEqual(49);
    expect(right).toBeGreaterThanOrEqual(49);
  });

  it('keeps nodes clear of the canvas tools and the run bar', () => {
    const { bottom, top } = getMargins(
      getCanvasFitViewOptions(true, true).padding ?? 0,
    );

    expect(top).toBeGreaterThanOrEqual(72);
    expect(bottom).toBeGreaterThanOrEqual(88);
  });

  it('keeps a margin at the top and bottom when nothing covers the canvas', () => {
    const { bottom, top } = getMargins(
      getCanvasFitViewOptions(false, false).padding ?? 0,
    );

    expect(top).toBeGreaterThanOrEqual(39);
    expect(bottom).toBeGreaterThanOrEqual(39);
  });
});
