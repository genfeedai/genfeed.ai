import type { WorkflowNode } from '@genfeedai/contracts/types';
import { fireEvent, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useCanvasKeyboardShortcuts } from './useCanvasKeyboardShortcuts';

const NODES = [
  { data: {}, id: 'one', position: { x: 0, y: 0 }, type: 'prompt' },
  { data: {}, id: 'two', position: { x: 400, y: 0 }, type: 'prompt' },
] as unknown as WorkflowNode[];

it.each([
  ['the selected nodes', ['two'], { nodes: [NODES[1]], padding: '12%' }],
  ['all nodes', [], { padding: '8%' }],
])('F fits %s with a margin', (_label, selectedNodeIds, expected) => {
  const fitView = vi.fn();
  renderHook(() =>
    useCanvasKeyboardShortcuts({
      addNode: vi.fn(),
      createGroup: vi.fn(),
      deleteGroup: vi.fn(),
      deleteSelectedElements: vi.fn(),
      fitView,
      groups: [],
      nodes: NODES,
      openNodeSearch: vi.fn(),
      openShortcutHelp: vi.fn(),
      selectedNodeIds,
      toggleNodeLock: vi.fn(),
      unlockAllNodes: vi.fn(),
    }),
  );

  fireEvent.keyDown(window, { key: 'f' });

  expect(fitView.mock.calls).toEqual([[{ duration: 200, ...expected }]]);
});
