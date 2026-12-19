import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  type Node,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithMessages } from '../controls/testMessages';
import { useSettingsStore } from '../stores/settingsStore';
import { useWorkflowStore } from '../stores/workflow';
import { CanvasControls } from './CanvasControls';

function renderControls() {
  renderWithMessages(
    <ReactFlowProvider>
      <CanvasControls />
    </ReactFlowProvider>,
  );
}

beforeEach(() => {
  useSettingsStore.setState({ debugMode: false });
  useWorkflowStore.getState().clearWorkflow();
  useWorkflowStore.temporal.getState().clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

let readNodes: () => Node[] = () => [];

function NodesProbe() {
  readNodes = useReactFlow().getNodes;
  return null;
}

describe('CanvasControls', () => {
  it('undoes and redoes the last graph edit', () => {
    useWorkflowStore.getState().addNode('llm', { x: 0, y: 0 });
    renderControls();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(useWorkflowStore.getState().nodes).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(useWorkflowStore.getState().nodes).toHaveLength(1);
  });

  it('offers no history step on an untouched graph', () => {
    renderControls();

    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled();
  });

  it('lays connected nodes out from left to right', async () => {
    // jsdom has no ResizeObserver, which React Flow needs to mount.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        disconnect() {}
        observe() {}
        unobserve() {}
      },
    );
    renderWithMessages(
      <ReactFlow
        defaultEdges={[{ id: 'edge', source: 'first', target: 'second' }]}
        defaultNodes={[
          { data: {}, id: 'first', position: { x: 500, y: 500 } },
          { data: {}, id: 'second', position: { x: 0, y: 0 } },
        ]}
      >
        <CanvasControls />
        <NodesProbe />
      </ReactFlow>,
    );

    fireEvent.click(screen.getByRole('button', { name: /auto-layout/i }));

    await waitFor(() => {
      const xOf = (id: string) =>
        readNodes().find((node) => node.id === id)?.position.x ?? Number.NaN;
      expect(xOf('first')).toBeLessThan(xOf('second'));
    });
  });

  it('says when debug mode is on', () => {
    useSettingsStore.setState({ debugMode: true });
    renderControls();

    expect(screen.getByText('Debug')).toBeInTheDocument();
  });
});
