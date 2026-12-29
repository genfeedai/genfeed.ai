import { DEFAULT_AGENT_CHAT_MODEL_KEY } from '@genfeedai/contracts/constants/agent-chat-models.constant';
import type { WorkflowEdge, WorkflowNode } from '@genfeedai/contracts/types';
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { ReactFlowProps } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodeWorkflowNodeTransfer,
  WORKFLOW_NODE_TRANSFER_TYPE,
} from '../lib/paletteTransfer';
import { useContextMenuStore } from '../stores/contextMenuStore';
import { useExecutionStore } from '../stores/execution';
import { useSettingsStore } from '../stores/settingsStore';
import { useUIStore } from '../stores/uiStore';
import { useWorkflowStore } from '../stores/workflow';
import { WorkflowCanvas } from './WorkflowCanvas';

type FlowProps = ReactFlowProps<WorkflowNode, WorkflowEdge>;

const { fitView, flow } = vi.hoisted(() => ({
  fitView: vi.fn(),
  flow: { props: {} as unknown },
}));

/**
 * jsdom has no layout, so React Flow itself is replaced by plain elements with
 * its class names. They report clicks through the props the canvas passes in.
 */
vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  Background: () => null,
  MiniMap: ({ className }: { className: string }) => (
    <div className={className} data-testid="minimap" />
  ),
  ReactFlow: (props: FlowProps) => {
    flow.props = props;
    return (
      <div>
        <div
          data-testid="pane"
          onClick={props.onPaneClick}
          onContextMenu={props.onPaneContextMenu}
        />
        {props.nodes?.map((node) => (
          <div
            className="react-flow__node"
            data-id={node.id}
            data-testid={node.id}
            key={node.id}
            onClick={(event) => props.onNodeClick?.(event, node)}
            onContextMenu={(event) => props.onNodeContextMenu?.(event, node)}
          >
            <div
              className="react-flow__handle"
              data-testid={`${node.id}-handle`}
            />
          </div>
        ))}
        {props.edges?.map((edge) => (
          <div
            data-testid={edge.id}
            key={edge.id}
            onClick={(event) => props.onEdgeClick?.(event, edge)}
            onContextMenu={(event) => props.onEdgeContextMenu?.(event, edge)}
          />
        ))}
        {props.children}
      </div>
    );
  },
  useReactFlow: () => ({
    fitView,
    screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({
      x: x - 100,
      y: y - 100,
    }),
  }),
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
}));

vi.mock('./CanvasControls', () => ({ CanvasControls: () => null }));
vi.mock('./GroupOverlay', () => ({ GroupOverlay: () => null }));
vi.mock('../nodes', () => ({ nodeTypes: {} }));
vi.mock('../nodes/NodeDetailModal', () => ({ NodeDetailModal: () => null }));
vi.mock('../components/MultiSelectToolbar', () => ({
  MultiSelectToolbar: () => null,
}));

function node(
  id: string,
  type: string,
  data: Record<string, unknown> = {},
  position = { x: 0, y: 0 },
): WorkflowNode {
  return { data, id, position, type } as unknown as WorkflowNode;
}

function edge(
  id: string,
  [source, sourceHandle]: [string, string],
  [target, targetHandle]: [string, string],
): WorkflowEdge {
  return { id, source, sourceHandle, target, targetHandle };
}

const WRITER = node('writer', 'llm');
const PAINTER = node('painter', 'imageGen', {}, { x: 400, y: 320 });
const FILMER = node('filmer', 'videoGen', {}, { x: 900, y: 700 });
const WRITER_TO_PAINTER = edge(
  'writer-painter',
  ['writer', 'text'],
  ['painter', 'prompt'],
);
const PAINTER_TO_FILMER = edge(
  'painter-filmer',
  ['painter', 'image'],
  ['filmer', 'image'],
);
const TEXT_ONLY_MODEL = {
  selectedModel: { inputSchema: { properties: { prompt: {} } } },
};
const IMAGE_MODEL = {
  selectedModel: { inputSchema: { properties: { start_image: {} } } },
};

const props = () => flow.props as FlowProps;
const workflow = () => useWorkflowStore.getState();
const ui = () => useUIStore.getState();

function renderCanvas(nodes: WorkflowNode[], edges: WorkflowEdge[] = []) {
  useWorkflowStore.setState({ edges, nodes });
  return render(<WorkflowCanvas />);
}

const edgeClasses = () =>
  Object.fromEntries(
    (props().edges ?? []).map((item) => [item.id, item.className]),
  );

const menuLabels = () =>
  screen.getAllByRole('menuitem').map((item) => item.textContent ?? '');

describe('WorkflowCanvas', () => {
  beforeEach(() => {
    fitView.mockReset();
    workflow().clearWorkflow();
    workflow().setSelectedNodeIds([]);
    useContextMenuStore.getState().close();
    useUIStore.setState({
      activeModal: null,
      connectionDropMenu: null,
      highlightedNodeIds: [],
      selectedEdgeId: null,
      selectedNodeId: null,
    });
    useExecutionStore.setState({
      activeNodeExecutions: new Map(),
      currentNodeId: null,
      executingNodeIds: [],
      isRunning: false,
    });
    useSettingsStore.setState({ showMinimap: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  describe('fitting', () => {
    it('opens with a margin on every side of the nodes', () => {
      render(<WorkflowCanvas />);

      expect(props().fitViewOptions).toEqual({
        padding: { bottom: '5%', top: '5%', x: '5%' },
      });
    });

    it('opens with the nodes clear of the canvas tools and the run bar', () => {
      render(<WorkflowCanvas hasBottomBar hasCanvasTools />);

      expect(props().fitViewOptions).toEqual({
        padding: { bottom: '88px', top: '72px', x: '5%' },
      });
    });

    const growWriter = () => {
      act(() => {
        props().onNodesChange?.({
          toArray: () => [
            {
              dimensions: { height: 400, width: 300 },
              id: 'writer',
              type: 'dimensions',
            },
          ],
        } as never);
      });
      vi.advanceTimersByTime(50);
    };

    it('fits again when a node grows before the canvas is touched', () => {
      vi.useFakeTimers();
      renderCanvas([WRITER]);

      growWriter();

      expect(workflow().nodes[0].measured).toEqual({ height: 400, width: 300 });
      expect(fitView).toHaveBeenCalledWith(props().fitViewOptions);
    });

    it.each([
      ['a press', () => fireEvent.pointerDown(screen.getByRole('application'))],
      [
        'a pan',
        () =>
          act(() => {
            props().onMoveStart?.(new MouseEvent('mousedown'), {
              x: 0,
              y: 0,
              zoom: 1,
            });
          }),
      ],
    ])('leaves the view alone after %s', (_label, touch) => {
      vi.useFakeTimers();
      renderCanvas([WRITER]);

      touch();
      growWriter();

      expect(fitView).not.toHaveBeenCalled();
    });
  });

  describe('edge styles', () => {
    const NODES = [WRITER, PAINTER, FILMER];
    const EDGES = [WRITER_TO_PAINTER, PAINTER_TO_FILMER];

    it('colors an edge by the type of its output', () => {
      renderCanvas(NODES, [
        ...EDGES,
        edge('from-nowhere', ['gone', 'text'], ['painter', 'prompt']),
        edge('unknown-handle', ['writer', 'nope'], ['painter', 'prompt']),
      ]);

      expect(edgeClasses()).toEqual({
        'from-nowhere': '',
        'painter-filmer': 'edge-image',
        'unknown-handle': '',
        'writer-painter': 'edge-text',
      });
      expect(props().edges?.map((item) => item.data?.dataType)).toEqual([
        'text',
        'image',
        null,
        null,
      ]);
    });

    it('marks an image edge into a model that takes no image', () => {
      const edges = [
        edge('into-images', ['source', 'image'], ['painter', 'images']),
        edge('first-frame', ['source', 'image'], ['filmer', 'image']),
        edge('last-frame', ['source', 'image'], ['filmer', 'lastFrame']),
        edge('prompt', ['writer', 'text'], ['filmer', 'prompt']),
      ];
      const nodes = (model: Record<string, unknown>) => [
        WRITER,
        node('source', 'imageGen'),
        node('painter', 'imageGen', model),
        node('filmer', 'videoGen', model),
      ];

      const { unmount } = renderCanvas(nodes(TEXT_ONLY_MODEL), edges);
      expect(edgeClasses()).toEqual({
        'first-frame': 'edge-image edge-disabled',
        'into-images': 'edge-image edge-disabled',
        'last-frame': 'edge-image edge-disabled',
        prompt: 'edge-text',
      });
      unmount();

      renderCanvas(nodes(IMAGE_MODEL), edges);
      expect(edgeClasses()).toEqual({
        'first-frame': 'edge-image',
        'into-images': 'edge-image',
        'last-frame': 'edge-image',
        prompt: 'edge-text',
      });
    });

    it('highlights what leads to the selected node and dims the rest', () => {
      renderCanvas(
        [...NODES, node('loner', 'llm'), node('other', 'imageGen')],
        [...EDGES, edge('apart', ['loner', 'text'], ['other', 'prompt'])],
      );

      act(() => {
        props().onSelectionChange?.({ edges: [], nodes: [PAINTER] });
      });
      expect(edgeClasses()).toEqual({
        apart: 'edge-text dimmed',
        'painter-filmer': 'edge-image dimmed',
        'writer-painter': 'edge-text highlighted',
      });

      act(() => {
        props().onSelectionChange?.({ edges: [], nodes: [] });
      });
      expect(edgeClasses()).toEqual({
        apart: 'edge-text',
        'painter-filmer': 'edge-image',
        'writer-painter': 'edge-text',
      });
    });

    it('shows the running step, the steps in the run and those outside', () => {
      useExecutionStore.setState({
        currentNodeId: 'writer',
        executingNodeIds: ['writer', 'painter'],
        isRunning: true,
      });
      renderCanvas(
        [
          ...NODES,
          node('loner', 'llm'),
          node('other', 'imageGen'),
          node('blocked', 'imageGen', TEXT_ONLY_MODEL),
        ],
        [
          ...EDGES,
          edge('apart', ['loner', 'text'], ['other', 'prompt']),
          edge('refused', ['painter', 'image'], ['blocked', 'images']),
        ],
      );

      expect(edgeClasses()).toEqual({
        apart: 'edge-text',
        'painter-filmer': 'edge-image active-pipe',
        refused: 'edge-image edge-disabled',
        'writer-painter': 'edge-text executing',
      });
    });

    it('counts every step as part of a run of the whole workflow', () => {
      useExecutionStore.setState({ isRunning: true });
      renderCanvas(NODES, EDGES);

      expect(edgeClasses()).toEqual({
        'painter-filmer': 'edge-image active-pipe',
        'writer-painter': 'edge-text active-pipe',
      });
    });

    it('shows a single node running on its own', () => {
      useExecutionStore.setState({
        activeNodeExecutions: new Map([['filmer', {}]]) as never,
      });
      renderCanvas(NODES, EDGES);

      expect(edgeClasses()).toEqual({
        'painter-filmer': 'edge-image executing',
        'writer-painter': 'edge-text',
      });
    });
  });

  describe('selecting', () => {
    it('selects a clicked node, but not through its handle', () => {
      renderCanvas([WRITER, PAINTER]);

      fireEvent.click(screen.getByTestId('writer'));
      expect(ui().selectedNodeId).toBe('writer');

      fireEvent.click(screen.getByTestId('painter-handle'));
      expect(ui().selectedNodeId).toBe('writer');
    });

    it('selects a clicked edge and clears everything on the empty canvas', () => {
      renderCanvas([WRITER, PAINTER], [WRITER_TO_PAINTER]);
      act(() => workflow().setSelectedNodeIds(['writer']));

      fireEvent.click(screen.getByTestId('writer-painter'));
      expect(ui().selectedEdgeId).toBe('writer-painter');

      fireEvent.click(screen.getByTestId('pane'));
      expect(ui().selectedEdgeId).toBeNull();
      expect(ui().selectedNodeId).toBeNull();
      expect(workflow().selectedNodeIds).toEqual([]);
    });

    it.each(['Delete', 'Backspace'])(
      'deletes the selected nodes and edges with %s',
      (key) => {
        renderCanvas(
          [WRITER, PAINTER, FILMER, node('loner', 'llm')],
          [WRITER_TO_PAINTER, { ...PAINTER_TO_FILMER, selected: true }],
        );
        act(() => workflow().setSelectedNodeIds(['loner']));

        fireEvent.keyDown(window, { key });

        expect(workflow().nodes.map(({ id }) => id)).toEqual([
          'writer',
          'painter',
          'filmer',
        ]);
        expect(workflow().edges.map(({ id }) => id)).toEqual([
          'writer-painter',
        ]);
      },
    );
  });

  describe('context menu', () => {
    it('offers node actions on a node', () => {
      renderCanvas([WRITER]);

      fireEvent.contextMenu(screen.getByTestId('writer'));

      expect(menuLabels().join()).toMatch(/Duplicate.*Lock Node.*Delete/);
    });

    it('offers to delete a connection on an edge', () => {
      renderCanvas([WRITER, PAINTER], [WRITER_TO_PAINTER]);

      fireEvent.contextMenu(screen.getByTestId('writer-painter'));
      fireEvent.click(
        screen.getByRole('menuitem', { name: /Delete Connection/ }),
      );

      expect(workflow().edges).toEqual([]);
    });

    it('offers canvas actions on the empty canvas', () => {
      renderCanvas([WRITER]);

      fireEvent.contextMenu(screen.getByTestId('pane'));

      expect(menuLabels().join()).toMatch(/Select All/);
      expect(menuLabels().join()).not.toMatch(/Lock Node/);
    });

    it('offers selection actions on a node of a larger selection only', () => {
      renderCanvas([WRITER, PAINTER, FILMER]);
      act(() => workflow().setSelectedNodeIds(['writer', 'painter']));

      fireEvent.contextMenu(screen.getByTestId('writer'));
      expect(menuLabels().join()).toMatch(/Delete 2 Nodes/);

      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(useContextMenuStore.getState().isOpen).toBe(false);

      fireEvent.contextMenu(screen.getByTestId('filmer'));
      expect(menuLabels().join()).toMatch(/Lock Node/);
    });

    it('offers selection actions on the selection box', () => {
      renderCanvas([WRITER, PAINTER]);

      act(() => {
        props().onSelectionContextMenu?.(
          { clientX: 10, clientY: 20 } as React.MouseEvent,
          [WRITER, PAINTER],
        );
      });

      expect(useContextMenuStore.getState()).toMatchObject({
        menuType: 'selection',
        position: { x: 10, y: 20 },
        targetIds: ['writer', 'painter'],
      });
    });

    // A long press reaches the trigger without a React Flow menu event.
    it.each([
      ['writer', /Lock Node/],
      ['pane', /Select All/],
    ])('opens the menu of what a long press is on: %s', (testId, label) => {
      vi.useFakeTimers();
      renderCanvas([WRITER]);

      fireEvent.pointerDown(screen.getByTestId(testId), {
        clientX: 30,
        clientY: 40,
        pointerType: 'touch',
      });
      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(menuLabels().join()).toMatch(label);
    });
  });

  describe('dropping a node on the canvas', () => {
    const drop = (data: Record<string, string>) => {
      const canvas = screen.getByRole('application');
      const event = createEvent.drop(canvas, {
        dataTransfer: { getData: (type: string) => data[type] ?? '' },
      });
      Object.defineProperties(event, {
        clientX: { value: 340 },
        clientY: { value: 260 },
      });
      fireEvent(canvas, event);
    };

    it('adds the node where it was dropped', () => {
      renderCanvas([]);

      drop({
        [WORKFLOW_NODE_TRANSFER_TYPE]: encodeWorkflowNodeTransfer({
          label: 'Image',
          type: 'imageGen',
        }),
      });

      expect(workflow().nodes).toEqual([
        expect.objectContaining({
          position: { x: 240, y: 160 },
          type: 'imageGen',
        }),
      ]);
    });

    it('ignores something else', () => {
      renderCanvas([]);

      drop({});

      expect(workflow().nodes).toEqual([]);
    });

    it('shows that a drop moves the item', () => {
      renderCanvas([]);
      const dataTransfer = { dropEffect: 'none' };

      fireEvent.dragOver(screen.getByRole('application'), { dataTransfer });

      expect(dataTransfer.dropEffect).toBe('move');
    });
  });

  it.each([
    ['I', 'imageGen', {}],
    [
      'V',
      'videoGen',
      {
        model: 'minimax/h3',
        aspectRatio: '16:9',
        duration: 8,
        generate_audio: true,
        resolution: '2K',
      },
    ],
    ['P', 'promptConstructor', {}],
    ['L', 'llm', { model: DEFAULT_AGENT_CHAT_MODEL_KEY }],
  ] as const)(
    'Shift+%s adds the %s action in the middle of the canvas',
    (key, actionId, parameters) => {
      renderCanvas([]);

      fireEvent.keyDown(window, { key, shiftKey: true });

      expect(workflow().nodes).toEqual([
        expect.objectContaining({
          data: expect.objectContaining({ actionId, parameters }),
          position: {
            x: window.innerWidth / 2 - 100,
            y: window.innerHeight / 2 - 100,
          },
          type: 'genfeedAction',
        }),
      ]);
    },
  );

  it('shows alignment lines only while a node is dragged', () => {
    const { container } = renderCanvas([
      WRITER,
      node('below', 'llm', {}, { x: 0, y: 500 }),
    ]);
    const lines = () => container.querySelectorAll('line').length;
    const event = new MouseEvent('mousemove');
    expect(lines()).toBe(0);

    act(() => props().onNodeDragStart?.(event, WRITER, [WRITER]));
    expect(lines()).toBeGreaterThan(0);
    act(() => props().onNodeDrag?.(event, WRITER, [WRITER]));
    expect(lines()).toBeGreaterThan(0);

    act(() => props().onNodeDragStop?.(event, WRITER, [WRITER]));
    expect(lines()).toBe(0);
  });

  describe('letting go of a new connection', () => {
    const release = (
      testId: string,
      from: [string | undefined, string | undefined] = ['writer', 'text'],
      point: Record<string, unknown> = { clientX: 340, clientY: 260 },
    ) =>
      act(() => {
        props().onConnectEnd?.(
          { target: screen.getByTestId(testId), ...point } as never,
          { fromHandle: { id: from[1] }, fromNode: { id: from[0] } } as never,
        );
      });

    it.each([
      ['mouse', { clientX: 340, clientY: 260 }],
      ['finger', { touches: [{ clientX: 340, clientY: 260 }] }],
    ])('asks what to add on the empty canvas (%s)', (_label, point) => {
      renderCanvas([WRITER]);

      release('pane', undefined, point);

      expect(ui().connectionDropMenu).toEqual({
        position: { x: 240, y: 160 },
        screenPosition: { x: 340, y: 260 },
        sourceHandleId: 'text',
        sourceHandleType: 'text',
        sourceNodeId: 'writer',
      });
    });

    it('connects to the matching input of the node under the pointer', () => {
      renderCanvas([WRITER, PAINTER]);

      release('painter');

      expect(workflow().edges).toEqual([
        expect.objectContaining({
          source: 'writer',
          sourceHandle: 'text',
          target: 'painter',
          targetHandle: 'prompt',
        }),
      ]);
    });

    it.each<[string, string, [string | undefined, string | undefined]]>([
      ['on the node it came from', 'writer', ['writer', 'text']],
      ['on a handle', 'painter-handle', ['writer', 'text']],
      ['on a node without a matching input', 'writer', ['painter', 'image']],
      ['without a source', 'pane', [undefined, undefined]],
      ['from a deleted node', 'pane', ['gone', 'text']],
      ['from an unknown handle', 'pane', ['writer', 'nope']],
    ])('does nothing %s', (_label, testId, from) => {
      renderCanvas([WRITER, PAINTER]);

      release(testId, from);

      expect(workflow().edges).toEqual([]);
      expect(ui().connectionDropMenu).toBeNull();
    });

    it('accepts only connections between matching types', () => {
      renderCanvas([WRITER, PAINTER]);
      const isValid = (sourceHandle: string, targetHandle: string) =>
        props().isValidConnection?.(
          edge('new', ['writer', sourceHandle], ['painter', targetHandle]),
        );

      expect(isValid('text', 'prompt')).toBe(true);
      expect(isValid('text', 'images')).toBe(false);
    });
  });

  describe('minimap', () => {
    const view = { x: 0, y: 0, zoom: 1 };
    const move = (phase: 'onMoveEnd' | 'onMoveStart') =>
      act(() => {
        props()[phase]?.(new MouseEvent('mousemove'), view);
      });
    const wait = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms);
      });

    it('shows while the canvas moves and fades shortly after', () => {
      vi.useFakeTimers();
      renderCanvas([WRITER]);
      const minimap = screen.getByTestId('minimap');
      expect(minimap).toHaveClass('opacity-0');

      move('onMoveStart');
      expect(minimap).toHaveClass('opacity-100');
      move('onMoveEnd');
      wait(1000);
      expect(minimap).toHaveClass('opacity-100');

      // Moving again starts the wait over.
      move('onMoveStart');
      wait(1000);
      expect(minimap).toHaveClass('opacity-100');
      move('onMoveEnd');
      move('onMoveEnd');
      wait(1500);
      expect(minimap).toHaveClass('opacity-0');
    });

    it('stays away when it is switched off', () => {
      useSettingsStore.setState({ showMinimap: false });
      renderCanvas([WRITER]);

      move('onMoveStart');
      move('onMoveEnd');

      expect(screen.queryByTestId('minimap')).not.toBeInTheDocument();
    });
  });

  it('removes an edge when React Flow reports it removed', () => {
    renderCanvas([WRITER, PAINTER], [WRITER_TO_PAINTER]);

    act(() => {
      props().onEdgesChange?.({
        toArray: () => [{ id: 'writer-painter', type: 'remove' }],
      } as never);
    });

    expect(workflow().edges).toEqual([]);
  });

  it.each([
    ['the shortcut list', { key: '?', shiftKey: true }, 'shortcutHelp'],
    ['node search', { ctrlKey: true, key: 'f' }, 'nodeSearch'],
  ])('opens %s from the keyboard', (_label, keys, modal) => {
    renderCanvas([WRITER]);

    fireEvent.keyDown(window, keys);

    expect(ui().activeModal).toBe(modal);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
