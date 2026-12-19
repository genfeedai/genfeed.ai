import type { FitViewOptions } from '@xyflow/react';

// React Flow reads a bare number as pixels, so a share of the canvas must be a
// percentage string. Each value is the empty space on one side.
export const FIT_PADDING = {
  canvas: '5%',
  graph: '8%',
  searchResult: '17%',
  selection: '12%',
  smallGraph: '10%',
} as const satisfies Record<string, `${number}%`>;

// The tool row ends about 48px below the canvas top; the run bar starts about
// 68px above its bottom. The first fit keeps nodes between them, so titles stay
// readable and a node's own buttons stay clickable.
export function getCanvasFitViewOptions(
  hasCanvasTools: boolean,
  hasBottomBar: boolean,
): FitViewOptions {
  return {
    padding: {
      bottom: hasBottomBar ? '88px' : FIT_PADDING.canvas,
      top: hasCanvasTools ? '72px' : FIT_PADDING.canvas,
      x: FIT_PADDING.canvas,
    },
  };
}
