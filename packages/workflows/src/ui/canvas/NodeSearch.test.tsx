import { NodeStatusEnum, type WorkflowNode } from '@genfeedai/contracts/types';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUIStore } from '../stores/uiStore';
import { useWorkflowStore } from '../stores/workflow';
import { NodeSearch } from './NodeSearch';

const { fitView } = vi.hoisted(() => ({ fitView: vi.fn() }));

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  useReactFlow: () => ({ fitView }),
}));

const node: WorkflowNode = {
  data: {
    label: 'Opening hook',
    prompt: '',
    status: NodeStatusEnum.IDLE,
    variables: {},
  },
  id: 'node-1',
  position: { x: 0, y: 0 },
  type: 'prompt',
};

describe('NodeSearch', () => {
  beforeEach(() => {
    fitView.mockReset();
    Element.prototype.scrollIntoView = vi.fn();
    useWorkflowStore.setState({ nodes: [node], selectedNodeIds: [] });
    useUIStore.setState({ activeModal: 'nodeSearch' });
  });

  afterEach(cleanup);

  it('frames the chosen node with a share of the canvas around it', () => {
    render(<NodeSearch />);

    fireEvent.click(screen.getByText('Opening hook'));

    expect(fitView).toHaveBeenCalledWith({
      duration: 300,
      nodes: [node],
      padding: '17%',
    });
    expect(useWorkflowStore.getState().selectedNodeIds).toEqual(['node-1']);
    expect(useUIStore.getState().activeModal).toBeNull();
  });
});
