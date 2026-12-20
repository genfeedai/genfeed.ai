import type { WorkflowEdge, WorkflowNode } from '@genfeedai/contracts/types';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextMenuItemConfig } from '../components/context-menu';
import type { WorkflowUIConfig } from '../provider/types';
import { WorkflowUIProvider } from '../provider/WorkflowUIProvider';
import { useContextMenuStore } from '../stores/contextMenuStore';
import { useWorkflowStore } from '../stores/workflow';
import { useContextMenu } from './useContextMenu';

// The canvas is drawn at 2x zoom, and writes land in the workflow store as they
// do in the app.
vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  useReactFlow: () => ({
    fitView: vi.fn(),
    getEdges: () => useWorkflowStore.getState().edges,
    getNodes: () => useWorkflowStore.getState().nodes,
    screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({
      x: x / 2,
      y: y / 2,
    }),
    setEdges: vi.fn(),
    setNodes: (update: (nodes: WorkflowNode[]) => WorkflowNode[]) =>
      useWorkflowStore.setState((state) => ({ nodes: update(state.nodes) })),
  }),
}));

function createNode(
  id: string,
  x: number,
  y: number,
  data: Record<string, unknown> = {},
): WorkflowNode {
  return {
    data: { label: id, status: 'idle', ...data },
    id,
    position: { x, y },
    type: 'imageGen',
  } as WorkflowNode;
}

const EDGES = [
  { id: 'edge-ab', source: 'a', target: 'b' },
  { id: 'edge-bc', source: 'b', target: 'c' },
] as WorkflowEdge[];

const initialWorkflow = useWorkflowStore.getState();
const initialMenu = useContextMenuStore.getState();

const NODE_TYPES = { annotation: () => null, genfeedAction: () => null };

function renderMenu(config: WorkflowUIConfig = {}) {
  const { result } = renderHook(() => useContextMenu(NODE_TYPES), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <WorkflowUIProvider config={config}>{children}</WorkflowUIProvider>
    ),
  });

  const ids = () => result.current.menuItems.map((item) => item.id);
  const find = (
    id: string,
    items: ContextMenuItemConfig[] = result.current.menuItems,
  ) => items.find((item) => item.id === id);
  const choose = async (id: string, submenuId?: string) => {
    const item = submenuId ? find(submenuId, find(id)?.submenu) : find(id);
    if (!item?.onClick) throw new Error(`No menu item ${submenuId ?? id}`);
    await act(async () => item.onClick?.());
  };

  return { choose, find, ids, menu: result };
}

const nodes = () => useWorkflowStore.getState().nodes;
const node = (id: string) => nodes().find((candidate) => candidate.id === id);
const nodeIds = () => nodes().map(({ id }) => id);
const addedNodes = () =>
  nodes().filter(({ id }) => !['a', 'b', 'c'].includes(id));

describe('useContextMenu', () => {
  beforeEach(() => {
    useContextMenuStore.setState(initialMenu, true);
    useWorkflowStore.setState(
      {
        ...initialWorkflow,
        edges: EDGES,
        nodes: [
          createNode('a', 0, 0, {
            error: 'Failed before',
            jobId: 'job-1',
            status: 'error',
          }),
          createNode('b', 100, 60),
          createNode('c', 200, 300, { isLocked: true }),
        ],
        workflowId: 'workflow-1',
      },
      true,
    );
  });

  afterEach(() => {
    useWorkflowStore.setState(initialWorkflow, true);
    useContextMenuStore.setState(initialMenu, true);
  });

  it('has no items until a menu opens, and none after it closes', () => {
    const { ids, menu } = renderMenu();
    expect(ids()).toEqual([]);

    act(() => menu.current.openEdgeMenu('edge-ab', 10, 20));
    expect(menu.current.isOpen).toBe(true);
    expect(menu.current.position).toEqual({ x: 10, y: 20 });
    expect(ids()).toEqual(['delete']);

    act(() => menu.current.close());
    expect(menu.current.isOpen).toBe(false);
    expect(ids()).toEqual([]);
  });

  it('has no items for a menu without a target', () => {
    const { ids, menu } = renderMenu();

    act(() => menu.current.openNodeMenu('', 0, 0));
    expect(ids()).toEqual([]);
    act(() => menu.current.openEdgeMenu('', 0, 0));
    expect(ids()).toEqual([]);
    act(() => menu.current.openSelectionMenu([], 0, 0));
    expect(ids()).toEqual([]);
  });

  it('deletes only the connection it was opened on', async () => {
    const { choose, menu } = renderMenu();
    act(() => menu.current.openEdgeMenu('edge-ab', 0, 0));

    await choose('delete');

    expect(useWorkflowStore.getState().edges.map(({ id }) => id)).toEqual([
      'edge-bc',
    ]);
    expect(nodeIds()).toEqual(['a', 'b', 'c']);
  });

  describe('node menu', () => {
    it('deletes the node together with its connections', async () => {
      const { choose, menu } = renderMenu();
      act(() => menu.current.openNodeMenu('b', 0, 0));

      await choose('delete');

      expect(nodeIds()).toEqual(['a', 'c']);
      expect(useWorkflowStore.getState().edges).toEqual([]);
    });

    it('duplicates the node beside the original', async () => {
      const { choose, menu } = renderMenu();
      act(() => menu.current.openNodeMenu('b', 0, 0));

      await choose('duplicate');

      expect(addedNodes()).toHaveLength(1);
      expect(addedNodes()[0].position).toEqual({ x: 150, y: 110 });
      expect(node('b')?.position).toEqual({ x: 100, y: 60 });
    });

    it('offers to lock an unlocked node and to unlock a locked one', async () => {
      const { choose, ids, menu } = renderMenu();
      act(() => menu.current.openNodeMenu('a', 0, 0));
      expect(ids()).toContain('lock');
      expect(ids()).not.toContain('unlock');

      await choose('lock');

      expect(node('a')?.data.isLocked).toBe(true);
      expect(ids()).toContain('unlock');
      expect(ids()).not.toContain('lock');

      await choose('unlock');

      expect(node('a')?.data.isLocked).toBe(false);
    });

    it('sets a colour and goes back to the default', async () => {
      const { choose, menu } = renderMenu();
      act(() => menu.current.openNodeMenu('a', 0, 0));

      await choose('setColor', 'color-blue');
      expect(node('a')?.data).toMatchObject({ color: '#3b82f6' });

      await choose('setColor', 'color-none');
      expect(node('a')?.data).toMatchObject({ color: undefined });
    });
  });

  describe('workflow thumbnail', () => {
    function withOutput(data: Record<string, unknown>) {
      useWorkflowStore.setState({ nodes: [createNode('a', 0, 0, data)] });
    }

    it.each([
      ['image', { outputImage: 'image.png' }, 'image.png'],
      [
        'video before image',
        { outputImage: 'image.png', outputVideo: 'video.mp4' },
        'video.mp4',
      ],
    ])('saves the node output: %s', async (_name, data, expected) => {
      withOutput(data);
      const saved: string[][] = [];
      const { choose, menu } = renderMenu({
        workflowsApi: {
          setThumbnail: async (workflowId, url, nodeId) => {
            saved.push([workflowId, url, nodeId]);
          },
        },
      });
      act(() => menu.current.openNodeMenu('a', 0, 0));

      await choose('setThumbnail');

      expect(saved).toEqual([['workflow-1', expected, 'a']]);
    });

    it('keeps the canvas usable when saving fails', async () => {
      withOutput({ outputImage: 'image.png' });
      const { choose, ids, menu } = renderMenu({
        workflowsApi: {
          setThumbnail: () => Promise.reject(new Error('offline')),
        },
      });
      act(() => menu.current.openNodeMenu('a', 0, 0));

      await expect(choose('setThumbnail')).resolves.toBeUndefined();

      expect(ids()).toContain('setThumbnail');
    });

    it('is offered only when it can be saved', () => {
      const workflowsApi = { setThumbnail: async () => {} };
      const isOffered = (config: WorkflowUIConfig) => {
        const { ids, menu } = renderMenu(config);
        act(() => menu.current.openNodeMenu('a', 0, 0));
        return ids().includes('setThumbnail');
      };

      expect(isOffered({ workflowsApi })).toBe(false);

      withOutput({ outputImage: 'image.png' });
      expect(isOffered({ workflowsApi })).toBe(true);
      expect(isOffered({})).toBe(false);

      act(() => useWorkflowStore.setState({ workflowId: null }));
      expect(isOffered({ workflowsApi })).toBe(false);
    });
  });

  describe('clipboard', () => {
    it('cannot paste before something is copied', async () => {
      const { choose, find, menu } = renderMenu();
      act(() => menu.current.openPaneMenu(0, 0));
      expect(find('paste')?.disabled).toBe(true);

      await choose('paste');

      expect(nodeIds()).toEqual(['a', 'b', 'c']);
    });

    it('pastes a fresh, selected copy where the menu was opened', async () => {
      const { choose, find, menu } = renderMenu();
      act(() => menu.current.openNodeMenu('a', 0, 0));
      await choose('copy');
      act(() => menu.current.openPaneMenu(400, 600));
      expect(find('paste')?.disabled).toBe(false);

      await choose('paste');

      expect(addedNodes()).toHaveLength(1);
      const [copy] = addedNodes();
      expect(copy.position).toEqual({ x: 200, y: 300 });
      expect(copy.data).toMatchObject({
        error: undefined,
        jobId: null,
        label: 'a',
        status: 'idle',
      });
      expect(useWorkflowStore.getState().selectedNodeIds).toEqual([copy.id]);
      expect(node('a')?.data).toMatchObject({ jobId: 'job-1' });

      await choose('paste');
      expect(new Set(nodeIds()).size).toBe(5);
    });

    it('pastes a cut node once', async () => {
      const { choose, find, menu } = renderMenu();
      act(() => menu.current.openNodeMenu('b', 0, 0));
      await choose('cut');
      expect(nodeIds()).toEqual(['a', 'c']);
      act(() => menu.current.openPaneMenu(0, 0));

      await choose('paste');

      expect(nodes()).toHaveLength(3);
      expect(nodes().at(-1)?.data.label).toBe('b');
      expect(find('paste')?.disabled).toBe(true);
    });

    it('keeps the clipboard when the node to copy or cut is gone', async () => {
      const { choose, find, menu } = renderMenu();
      act(() => menu.current.openNodeMenu('missing', 0, 0));

      await choose('copy');
      await choose('cut');
      act(() => menu.current.openPaneMenu(0, 0));

      expect(find('paste')?.disabled).toBe(true);
      expect(nodeIds()).toEqual(['a', 'b', 'c']);
    });
  });

  it.each([
    ['ai', 'imageGen', 'genfeedAction'],
    ['input', 'promptConstructor', 'genfeedAction'],
    ['processing', 'annotation', 'annotation'],
  ])(
    'adds the chosen %s action %s where the pane menu was opened',
    async (category, actionId, type) => {
      const { choose, menu } = renderMenu();
      act(() => menu.current.openPaneMenu(400, 600));

      await choose(`add-${category}`, `add-${actionId}`);

      expect(addedNodes()).toHaveLength(1);
      expect(addedNodes()[0]).toMatchObject({
        data: { actionId },
        position: { x: 200, y: 300 },
        type,
      });
    },
  );

  it('offers only the nodes the canvas can draw', () => {
    const { find, ids, menu } = renderMenu();
    act(() => menu.current.openPaneMenu(0, 0));

    const offered = (category: string) =>
      find(`add-${category}`)?.submenu?.map(({ id }) => id);
    expect(offered('input')).toEqual([
      'add-promptConstructor',
      'add-castPrompt',
    ]);
    expect(offered('processing')).toContain('add-annotation');
    expect(offered('processing')).not.toContain('add-resize');
    expect(ids()).not.toContain('add-composition');
  });

  describe('selection menu', () => {
    it('lines the nodes up on their average position', async () => {
      const { choose, menu } = renderMenu();
      act(() => menu.current.openSelectionMenu(['a', 'b'], 0, 0));

      await choose('align-horizontal');
      expect(nodes().map(({ position }) => position)).toEqual([
        { x: 0, y: 30 },
        { x: 100, y: 30 },
        { x: 200, y: 300 },
      ]);

      await choose('align-vertical');
      expect(nodes().map(({ position }) => position)).toEqual([
        { x: 50, y: 30 },
        { x: 50, y: 30 },
        { x: 200, y: 300 },
      ]);
    });

    it.each([
      ['a single node', ['a']],
      ['one node left of two', ['a', 'missing']],
    ])('does not move %s', async (_name, selection) => {
      const { choose, menu } = renderMenu();
      act(() => menu.current.openSelectionMenu(selection, 0, 0));
      const before = nodes();

      await choose('align-horizontal');
      await choose('align-vertical');

      expect(nodes()).toEqual(before);
    });

    it('groups two or more nodes, never one', async () => {
      const { choose, menu } = renderMenu();
      act(() => menu.current.openSelectionMenu(['a'], 0, 0));
      await choose('group');
      expect(useWorkflowStore.getState().groups).toEqual([]);

      act(() => menu.current.openSelectionMenu(['a', 'b'], 0, 0));
      await choose('group');
      expect(
        useWorkflowStore.getState().groups.map((group) => group.nodeIds),
      ).toEqual([['a', 'b']]);
    });

    it('locks and unlocks a mixed selection without flipping any node', async () => {
      const { choose, menu } = renderMenu();
      const locks = () => nodes().map(({ data }) => Boolean(data.isLocked));
      act(() => menu.current.openSelectionMenu(['a', 'b', 'c'], 0, 0));
      expect(locks()).toEqual([false, false, true]);

      await choose('lock-all');
      expect(locks()).toEqual([true, true, true]);

      act(() => menu.current.openSelectionMenu(['a', 'b'], 0, 0));
      await choose('unlock-all');
      act(() => menu.current.openSelectionMenu(['a', 'b', 'c'], 0, 0));
      await choose('unlock-all');
      expect(locks()).toEqual([false, false, false]);
    });

    it('duplicates and deletes the whole selection', async () => {
      const { choose, menu } = renderMenu();
      act(() => menu.current.openSelectionMenu(['a', 'b'], 0, 0));

      await choose('duplicate-all');
      expect(addedNodes().map(({ data }) => data.label)).toEqual(['a', 'b']);

      await choose('delete-all');
      expect(nodes()).toHaveLength(3);
      expect(node('a')).toBeUndefined();
      expect(node('b')).toBeUndefined();
      expect(node('c')).toBeDefined();
    });
  });
});
