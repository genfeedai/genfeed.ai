import type { WorkflowNode } from '@genfeedai/contracts/types';
import { act, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkflowStore } from '../stores/workflow';
import type { NodeGroup } from '../types/groups';
import { useCanvasKeyboardShortcuts } from './useCanvasKeyboardShortcuts';

const NODES = [
  { data: {}, id: 'one', position: { x: 0, y: 0 }, type: 'prompt' },
  { data: {}, id: 'two', position: { x: 400, y: 0 }, type: 'prompt' },
] as unknown as WorkflowNode[];

const GROUPS: NodeGroup[] = [
  {
    color: 'blue',
    id: 'group-one',
    isLocked: false,
    name: 'First',
    nodeIds: ['one'],
  },
  {
    color: 'red',
    id: 'group-two',
    isLocked: false,
    name: 'Second',
    nodeIds: ['two'],
  },
];

function renderShortcuts(selectedNodeIds: string[] = []) {
  const actions = {
    addNode: vi.fn(() => 'new-node'),
    createGroup: vi.fn(() => 'new-group'),
    deleteGroup: vi.fn(),
    deleteSelectedElements: vi.fn(),
    fitView: vi.fn(),
    openNodeSearch: vi.fn(),
    openShortcutHelp: vi.fn(),
    toggleNodeLock: vi.fn(),
    unlockAllNodes: vi.fn(),
  };
  renderHook(() =>
    useCanvasKeyboardShortcuts({
      ...actions,
      groups: GROUPS,
      nodes: NODES,
      selectedNodeIds,
    }),
  );
  return {
    ...actions,
    /** The actions that ran, with their arguments. */
    calls: () =>
      Object.fromEntries(
        Object.entries(actions)
          .filter(([, action]) => action.mock.calls.length > 0)
          .map(([name, action]) => [name, action.mock.calls]),
      ),
  };
}

describe('useCanvasKeyboardShortcuts', () => {
  it.each([
    ['the selected nodes', ['two'], { nodes: [NODES[1]], padding: '12%' }],
    ['all nodes', [], { padding: '8%' }],
  ])('F fits %s with a margin', (_label, selectedNodeIds, expected) => {
    const { calls } = renderShortcuts(selectedNodeIds);

    fireEvent.keyDown(window, { key: 'f' });

    expect(calls()).toEqual({ fitView: [[{ duration: 200, ...expected }]] });
  });

  it.each(['Delete', 'Backspace'])('%s deletes the selection', (key) => {
    const { calls } = renderShortcuts(['one']);

    fireEvent.keyDown(window, { key });

    expect(calls()).toEqual({ deleteSelectedElements: [[]] });
  });

  it('opens help with ? and node search with Ctrl+F', () => {
    const { calls } = renderShortcuts();

    fireEvent.keyDown(window, { key: '?', shiftKey: true });
    expect(calls()).toEqual({ openShortcutHelp: [[]] });

    fireEvent.keyDown(window, { ctrlKey: true, key: 'f' });
    expect(calls()).toEqual({ openNodeSearch: [[]], openShortcutHelp: [[]] });
  });

  it('toggles the lock of every selected node with L', () => {
    const { calls } = renderShortcuts(['one', 'two']);

    fireEvent.keyDown(window, { key: 'l' });

    expect(calls()).toEqual({ toggleNodeLock: [['one'], ['two']] });
  });

  it('groups a selection of two or more nodes with Ctrl+G', () => {
    const { calls } = renderShortcuts(['one', 'two']);

    fireEvent.keyDown(window, { ctrlKey: true, key: 'g' });

    expect(calls()).toEqual({ createGroup: [[['one', 'two']]] });
  });

  it('does not group a single node', () => {
    const { calls } = renderShortcuts(['one']);

    fireEvent.keyDown(window, { ctrlKey: true, key: 'g' });

    expect(calls()).toEqual({});
  });

  // macOS reports the plain letter while Cmd is held; Windows and Linux report
  // the capital for Ctrl+Shift.
  describe.each([
    ['Cmd', { metaKey: true, shiftKey: true }, (key: string) => key],
    [
      'Ctrl',
      { ctrlKey: true, shiftKey: true },
      (key: string) => key.toUpperCase(),
    ],
  ])('%s+Shift shortcuts', (_label, modifiers, reported) => {
    beforeEach(() => {
      useWorkflowStore.getState().clearWorkflow();
      useWorkflowStore.temporal.getState().clear();
    });

    afterEach(() => {
      useWorkflowStore.getState().clearWorkflow();
      useWorkflowStore.temporal.getState().clear();
    });

    it('G deletes the group of the selected node', () => {
      const { calls } = renderShortcuts(['two']);

      fireEvent.keyDown(window, { ...modifiers, key: reported('g') });

      expect(calls()).toEqual({ deleteGroup: [['group-two']] });
    });

    it('G leaves the groups alone when nothing is selected', () => {
      const { calls } = renderShortcuts();

      fireEvent.keyDown(window, { ...modifiers, key: reported('g') });

      expect(calls()).toEqual({});
    });

    it('L unlocks all nodes', () => {
      const { calls } = renderShortcuts(['one']);

      fireEvent.keyDown(window, { ...modifiers, key: reported('l') });

      expect(calls()).toEqual({ unlockAllNodes: [[]] });
    });

    it('Z redoes the change that Z without Shift undid', () => {
      renderShortcuts();
      act(() => {
        useWorkflowStore.getState().addNode('llm', { x: 0, y: 0 });
      });
      expect(useWorkflowStore.getState().nodes).toHaveLength(1);

      fireEvent.keyDown(window, { ...modifiers, key: 'z', shiftKey: false });
      expect(useWorkflowStore.getState().nodes).toHaveLength(0);

      fireEvent.keyDown(window, { ...modifiers, key: reported('z') });
      expect(useWorkflowStore.getState().nodes).toHaveLength(1);
    });
  });

  it.each([
    ['I', 'imageGen'],
    ['V', 'videoGen'],
    ['L', 'llm'],
  ])('Shift+%s adds a %s node in the middle of the window', (key, type) => {
    const { calls } = renderShortcuts(['one']);

    fireEvent.keyDown(window, { key, shiftKey: true });

    expect(calls()).toEqual({
      addNode: [
        [
          type,
          { x: window.innerWidth / 2 - 150, y: window.innerHeight / 2 - 150 },
        ],
      ],
    });
  });

  it.each([
    ['an input', '<input />'],
    ['a text area', '<textarea></textarea>'],
    ['a rich text box', '<div role="textbox"><p></p></div>'],
    ['a combobox', '<button role="combobox"></button>'],
    ['a search box', '<div role="searchbox"></div>'],
  ])('leaves keys typed in %s alone', (_label, html) => {
    const { calls } = renderShortcuts(['one', 'two']);
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    const target = host.querySelector('p') ?? host.firstElementChild;
    if (!target) throw new Error('missing target');

    for (const key of ['Backspace', 'f', 'l']) {
      fireEvent.keyDown(target, { key });
    }
    host.remove();

    expect(calls()).toEqual({});
  });
});
