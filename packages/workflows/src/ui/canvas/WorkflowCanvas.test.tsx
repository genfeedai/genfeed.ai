import { cleanup, render } from '@testing-library/react';
import type { ReactFlowProps } from '@xyflow/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkflowCanvas } from './WorkflowCanvas';

const { flow } = vi.hoisted(() => ({
  flow: { fitViewOptions: undefined as ReactFlowProps['fitViewOptions'] },
}));

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  ReactFlow: ({ fitViewOptions }: ReactFlowProps) => {
    flow.fitViewOptions = fitViewOptions;
    return null;
  },
  useReactFlow: () => ({ fitView: vi.fn() }),
}));

vi.mock('../nodes', () => ({ nodeTypes: {} }));
vi.mock('../nodes/NodeDetailModal', () => ({ NodeDetailModal: () => null }));
vi.mock('../components/GlobalImageHistory', () => ({
  GlobalImageHistory: () => null,
}));
vi.mock('../components/MultiSelectToolbar', () => ({
  MultiSelectToolbar: () => null,
}));

describe('WorkflowCanvas', () => {
  afterEach(cleanup);

  it('opens with a margin on every side of the nodes', () => {
    render(<WorkflowCanvas />);

    expect(flow.fitViewOptions).toEqual({
      padding: { bottom: '5%', top: '5%', x: '5%' },
    });
  });

  it('opens with the nodes clear of the canvas tools and the run bar', () => {
    render(<WorkflowCanvas hasBottomBar hasCanvasTools />);

    expect(flow.fitViewOptions).toEqual({
      padding: { bottom: '88px', top: '72px', x: '5%' },
    });
  });
});
