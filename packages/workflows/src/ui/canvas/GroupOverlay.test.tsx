import type { WorkflowNode } from '@genfeedai/contracts/types';
import {
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { ReactFlow } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkflowStore } from '../stores/workflow';
import type { NodeGroup } from '../types/groups';
import { GroupOverlay } from './GroupOverlay';

const ZOOM = 2;

const NODES = [
  { id: 'one', measured: { height: 80, width: 160 }, position: { x: 0, y: 0 } },
  { id: 'two', position: { x: 300, y: 100 } },
  { id: 'outside', position: { x: 900, y: 900 } },
].map((node) => ({
  ...node,
  data: { label: node.id },
  type: 'default',
})) as unknown as WorkflowNode[];

function Canvas() {
  const nodes = useWorkflowStore((state) => state.nodes);
  return (
    <ReactFlow
      defaultViewport={{ x: 0, y: 0, zoom: ZOOM }}
      nodes={nodes}
      onNodesChange={(changes) =>
        useWorkflowStore.getState().onNodesChange(changes.toArray())
      }
    >
      <GroupOverlay />
    </ReactFlow>
  );
}

function renderGroups(...groups: Partial<NodeGroup>[]) {
  useWorkflowStore.setState({
    groups: groups.map((group, index) => ({
      color: 'blue',
      id: `group-${index}`,
      isLocked: false,
      name: 'Intro',
      nodeIds: ['one', 'two'],
      ...group,
    })),
    isDirty: false,
    nodes: NODES,
  });
  return render(<Canvas />);
}

const group = () => useWorkflowStore.getState().groups[0];
const positions = () =>
  Object.fromEntries(
    useWorkflowStore
      .getState()
      .nodes.map((node) => [node.id, [node.position.x, node.position.y]]),
  );
const header = () => {
  const element = screen.getByRole('button', { name: 'Intro' }).parentElement;
  if (!element) throw new Error('missing group header');
  return element;
};

/**
 * A press and release. The canvas starts a pan on the press and holds the
 * window's mouse events until the release; it reads `view`, which jsdom leaves
 * empty.
 */
function press(element: HTMLElement) {
  for (const event of [
    createEvent.mouseDown(element),
    createEvent.mouseUp(element),
  ]) {
    Object.defineProperty(event, 'view', { value: window });
    fireEvent(element, event);
  }
}

describe('GroupOverlay', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        disconnect() {}
        observe() {}
        unobserve() {}
      },
    );
    useWorkflowStore.getState().clearWorkflow();
  });

  afterEach(() => {
    useWorkflowStore.getState().clearWorkflow();
    vi.unstubAllGlobals();
  });

  it('frames its nodes with room for the header', async () => {
    renderGroups({});

    await screen.findByRole('button', { name: 'Intro' });

    // Nodes span 0..500 by 0..200; an unmeasured node counts as 200 by 100.
    expect(header()).toHaveStyle({
      height: '32px',
      left: '-24px',
      top: '-56px',
      width: '548px',
    });
  });

  it('shows nothing without groups, or for a group whose nodes are gone', () => {
    const { unmount } = renderGroups();
    expect(screen.queryByTitle('Delete group')).not.toBeInTheDocument();
    unmount();

    renderGroups({ nodeIds: ['deleted'] }, { nodeIds: [] });
    expect(screen.queryByTitle('Delete group')).not.toBeInTheDocument();
  });

  describe('renaming', () => {
    const openName = async () => {
      renderGroups({});
      fireEvent.click(await screen.findByRole('button', { name: 'Intro' }));
      return screen.getByRole('textbox', { name: 'Group name' });
    };

    it('starts with the current name selected', async () => {
      const input = (await openName()) as HTMLInputElement;

      expect(input).toHaveFocus();
      expect(input.value.slice(input.selectionStart ?? 0)).toBe('Intro');
    });

    it.each([
      [
        'Enter',
        (input: HTMLElement) => fireEvent.keyDown(input, { key: 'Enter' }),
      ],
      ['leaving the field', (input: HTMLElement) => fireEvent.blur(input)],
    ])('saves the trimmed name on %s', async (_label, finish) => {
      const input = await openName();

      fireEvent.change(input, { target: { value: '  Opening  ' } });
      finish(input);

      expect(group().name).toBe('Opening');
      expect(
        screen.getByRole('button', { name: 'Opening' }),
      ).toBeInTheDocument();
    });

    it('keeps the old name on Escape', async () => {
      const input = await openName();

      fireEvent.change(input, { target: { value: 'Opening' } });
      fireEvent.keyDown(input, { key: 'Escape' });

      expect(group().name).toBe('Intro');
      expect(screen.getByRole('button', { name: 'Intro' })).toBeInTheDocument();
    });

    it('does not accept a blank name', async () => {
      const input = await openName();

      fireEvent.change(input, { target: { value: '   ' } });
      fireEvent.keyDown(input, { key: 'Enter' });

      expect(group().name).toBe('Intro');
    });
  });

  it('changes the color and closes the picker', async () => {
    renderGroups({});

    fireEvent.click(await screen.findByTitle('Change group color'));
    fireEvent.click(screen.getByTitle('green'));

    expect(group().color).toBe('green');
    expect(screen.queryByTitle('green')).not.toBeInTheDocument();
  });

  it('closes the color picker on a click outside it only', async () => {
    renderGroups({});
    fireEvent.click(await screen.findByTitle('Change group color'));

    press(screen.getByTitle('green'));
    expect(screen.getByTitle('green')).toBeInTheDocument();

    press(document.body);
    expect(screen.queryByTitle('green')).not.toBeInTheDocument();
    expect(group().color).toBe('blue');
  });

  it('locks and unlocks the group with its nodes', async () => {
    renderGroups({});
    const lockedNodes = () =>
      useWorkflowStore
        .getState()
        .nodes.filter((node) => node.data.isLocked)
        .map((node) => node.id);

    fireEvent.click(await screen.findByTitle('Lock group'));
    expect(screen.getByText('LOCKED')).toBeInTheDocument();
    expect(lockedNodes()).toEqual(['one', 'two']);

    fireEvent.click(screen.getByTitle('Unlock group'));
    expect(screen.queryByText('LOCKED')).not.toBeInTheDocument();
    expect(lockedNodes()).toEqual([]);
  });

  it('deletes the group and keeps its nodes', async () => {
    renderGroups({});

    fireEvent.click(await screen.findByTitle('Delete group'));

    expect(useWorkflowStore.getState().groups).toEqual([]);
    expect(useWorkflowStore.getState().nodes).toHaveLength(3);
  });

  describe('dragging the header', () => {
    it('moves the nodes of the group by the distance on the canvas', async () => {
      renderGroups({});
      await screen.findByRole('button', { name: 'Intro' });

      fireEvent.pointerDown(header(), { clientX: 10, clientY: 10 });
      fireEvent.mouseMove(window, { clientX: 50, clientY: 30 });

      await waitFor(() =>
        expect(positions()).toEqual({
          one: [20, 10],
          outside: [900, 900],
          two: [320, 110],
        }),
      );

      fireEvent.mouseUp(window);
      expect(useWorkflowStore.getState().isDirty).toBe(true);

      fireEvent.mouseMove(window, { clientX: 500, clientY: 500 });
      expect(positions().one).toEqual([20, 10]);
    });

    it.each([
      ['the group is locked', { isLocked: true }, () => header()],
      [
        'the press starts on a button',
        {},
        () => within(header()).getByTitle('Delete group'),
      ],
    ])('does not move anything when %s', async (_label, extra, target) => {
      renderGroups(extra);
      await screen.findByRole('button', { name: 'Intro' });

      fireEvent.pointerDown(target(), { clientX: 10, clientY: 10 });
      fireEvent.mouseMove(window, { clientX: 50, clientY: 30 });
      fireEvent.mouseUp(window);

      expect(positions()).toEqual({
        one: [0, 0],
        outside: [900, 900],
        two: [300, 100],
      });
      expect(useWorkflowStore.getState().isDirty).toBe(false);
    });
  });
});
