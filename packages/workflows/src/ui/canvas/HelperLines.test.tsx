import type { WorkflowNode } from '@genfeedai/contracts/types';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkflowStore } from '../stores/workflow';
import { HelperLines } from './HelperLines';

const viewport = vi.hoisted(() => ({ current: { x: 0, y: 0, zoom: 1 } }));

vi.mock('@xyflow/react', () => ({ useViewport: () => viewport.current }));

function node(
  id: string,
  x: number,
  y: number,
  extra: Partial<WorkflowNode> = {},
): WorkflowNode {
  return {
    data: {},
    id,
    measured: { height: 100, width: 200 },
    position: { x, y },
    type: 'llm',
    ...extra,
  } as unknown as WorkflowNode;
}

/** Lines drawn while `draggingNodeId` moves, as [x1, y1, x2, y2]. */
function linesFor(nodes: WorkflowNode[], draggingNodeId: string | null) {
  useWorkflowStore.setState({ nodes });
  const { container } = render(<HelperLines draggingNodeId={draggingNodeId} />);
  return [...container.querySelectorAll('line')].map((line) =>
    ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name))),
  );
}

describe('HelperLines', () => {
  beforeEach(() => {
    viewport.current = { x: 0, y: 0, zoom: 1 };
    useWorkflowStore.getState().clearWorkflow();
  });

  it.each([
    ['no node is dragged', [node('a', 0, 0), node('b', 0, 400)], null],
    ['the dragged node is gone', [node('b', 0, 400)], 'a'],
    ['there is no other node', [node('a', 0, 0)], 'a'],
    [
      'the only aligned node moves with the selection',
      [node('a', 0, 0), node('b', 0, 400, { selected: true })],
      'a',
    ],
    ['nothing lines up', [node('a', 0, 0), node('b', 1000, 400)], 'a'],
  ])('draws nothing when %s', (_label, nodes, draggingNodeId) => {
    expect(linesFor(nodes, draggingNodeId)).toEqual([]);
  });

  it('marks the left edge, right edge and center of a node below', () => {
    expect(linesFor([node('a', 0, 0), node('b', 0, 400)], 'a')).toEqual([
      [0, -20, 0, 520],
      [200, -20, 200, 520],
      [100, -20, 100, 520],
    ]);
  });

  it('marks the top edge, bottom edge and center of a node beside it', () => {
    expect(linesFor([node('a', 0, 0), node('b', 500, 0)], 'a')).toEqual([
      [-20, 0, 720, 0],
      [-20, 100, 720, 100],
      [-20, 50, 720, 50],
    ]);
  });

  it.each([
    ['5 px away', 5, 1],
    ['6 px away', 6, 0],
  ])('snaps to an edge %s: %i px gives %i line', (_label, gap, count) => {
    // Only a's right edge and b's left edge come close.
    const lines = linesFor([node('a', 0, 0), node('b', 200 + gap, 400)], 'a');

    expect(lines).toHaveLength(count);
  });

  it('draws one line for two nodes on the same edge', () => {
    const lines = linesFor(
      [node('a', 0, 0), node('b', 200, 400), node('c', 200, 800)],
      'a',
    );

    expect(lines.map(([x]) => x)).toEqual([200]);
  });

  it('uses the set size, then 220 by 100, for a node not measured yet', () => {
    const lines = linesFor(
      [
        node('a', 0, 0, { measured: undefined }),
        node('b', 1000, 100, { height: 60, measured: undefined, width: 80 }),
        node('c', 220, 1000, { measured: undefined }),
      ],
      'a',
    );

    expect(lines).toEqual([
      [-20, 100, 1100, 100],
      [220, -20, 220, 1120],
    ]);
  });

  it('follows the canvas pan and zoom', () => {
    viewport.current = { x: 30, y: 40, zoom: 2 };

    expect(linesFor([node('a', 0, 0), node('b', 200, 400)], 'a')).toEqual([
      [430, 0, 430, 1080],
    ]);
    expect(linesFor([node('a', 0, 0), node('b', 600, 100)], 'a')).toEqual([
      [-10, 240, 1670, 240],
    ]);
  });
});
