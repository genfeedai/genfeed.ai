import { describe, expect, it } from 'vitest';
import {
  formatWorkflowEstimateLabel,
  selectWorkflowEstimateTopologyKey,
} from './workflow-estimate';

describe('workflow-estimate topology selector', () => {
  it('returns the exact same topology key when only position, selection, or dragging changes', () => {
    const baseState = {
      edges: [{ id: 'e-1', source: 'n-1', target: 'n-2' }],
      nodes: [
        {
          data: { config: { model: 'flux' }, label: 'Generate Image' },
          dragging: false,
          id: 'n-1',
          position: { x: 10, y: 20 },
          selected: false,
          type: 'imageGen',
        },
        {
          data: { config: {}, label: 'Output' },
          dragging: false,
          id: 'n-2',
          position: { x: 300, y: 20 },
          selected: false,
          type: 'output',
        },
      ],
    };

    const draggedState = {
      edges: baseState.edges,
      nodes: [
        {
          ...baseState.nodes[0],
          dragging: true,
          position: { x: 450, y: 180 },
          selected: true,
        },
        baseState.nodes[1],
      ],
    };

    expect(selectWorkflowEstimateTopologyKey(draggedState)).toBe(
      selectWorkflowEstimateTopologyKey(baseState),
    );
  });

  it('changes the topology key when nodes, edges, or node config change', () => {
    const first = {
      edges: [{ id: 'e-1', source: 'n-1', target: 'n-2' }],
      nodes: [
        {
          data: { config: { model: 'flux' }, label: 'Generate Image' },
          id: 'n-1',
          type: 'imageGen',
        },
      ],
    };

    const updatedConfig = {
      edges: first.edges,
      nodes: [
        {
          data: { config: { model: 'veo' }, label: 'Generate Image' },
          id: 'n-1',
          type: 'imageGen',
        },
      ],
    };

    const updatedEdges = {
      edges: [],
      nodes: first.nodes,
    };

    expect(selectWorkflowEstimateTopologyKey(updatedConfig)).not.toBe(
      selectWorkflowEstimateTopologyKey(first),
    );
    expect(selectWorkflowEstimateTopologyKey(updatedEdges)).not.toBe(
      selectWorkflowEstimateTopologyKey(first),
    );
    expect(formatWorkflowEstimateLabel({ edges: [], nodes: [] })).toBeNull();
  });
});
