import type { WorkflowNode } from '@genfeedai/contracts/types';
import { render } from '@testing-library/react';
import { Position } from '@xyflow/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useWorkflowStore } from '../stores/workflow';
import { ReferenceEdge } from './ReferenceEdge';

function renderEdge(selectedNodeId?: string) {
  useWorkflowStore.setState({
    nodes: ['from', 'to', 'other'].map((id) => ({
      data: {},
      id,
      position: { x: 0, y: 0 },
      selected: id === selectedNodeId,
      type: 'llm',
    })) as unknown as WorkflowNode[],
  });
  const { container } = render(
    <svg>
      <title>Edge</title>
      <ReferenceEdge
        id="edge-1"
        source="from"
        sourcePosition={Position.Right}
        sourceX={0}
        sourceY={0}
        target="to"
        targetPosition={Position.Left}
        targetX={100}
        targetY={50}
      />
    </svg>,
  );
  const gradient = container.querySelector('linearGradient');
  return {
    container,
    gradientId: gradient?.id,
    opacities: [...container.querySelectorAll('stop')].map((stop) =>
      Number(stop.getAttribute('stop-opacity')),
    ),
    path: container.querySelector<SVGPathElement>('path.react-flow__edge-path'),
  };
}

describe('ReferenceEdge', () => {
  beforeEach(() => {
    useWorkflowStore.getState().clearWorkflow();
  });

  it.each([
    ['nothing', undefined],
    ['an unrelated node', 'other'],
  ])('is dimmed while %s is selected', (_label, selectedNodeId) => {
    const { opacities } = renderEdge(selectedNodeId);

    expect(opacities).toEqual([0.25, 0.1, 0.25]);
  });

  it.each(['from', 'to'])('stands out while its %s node is selected', (id) => {
    const { opacities } = renderEdge(id);

    expect(opacities).toEqual([1, 0.55, 1]);
  });

  it('draws a dashed line in its own gradient', () => {
    const { gradientId, path } = renderEdge('from');

    expect(gradientId).toBeTruthy();
    expect(path?.style.stroke).toContain(`#${gradientId}`);
    expect(path?.style.strokeDasharray).toBe('6 4');
  });

  it('can be picked up along a wider invisible line on the same path', () => {
    const { container, path } = renderEdge();

    const hitAreas = [
      ...container.querySelectorAll('path.react-flow__edge-interaction'),
    ];
    expect(hitAreas).not.toHaveLength(0);
    for (const hitArea of hitAreas) {
      expect(hitArea.getAttribute('d')).toBe(path?.getAttribute('d'));
      expect(Number(hitArea.getAttribute('stroke-width'))).toBeGreaterThan(2);
    }
  });
});
