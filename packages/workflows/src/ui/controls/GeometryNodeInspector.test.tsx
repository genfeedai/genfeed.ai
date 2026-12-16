import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useUIStore } from '../stores/uiStore';
import { useWorkflowStore } from '../stores/workflow';
import GeometryNodeInspector from './GeometryNodeInspector';
import { renderWithMessages } from './testMessages';

function renderInspector(model: string) {
  useWorkflowStore.setState({
    getConnectedInputs: () => new Map(),
    nodes: [
      {
        data: {
          characterOrientation: 'image',
          keepOriginalSound: true,
          label: 'Motion Control',
          mode: 'video_transfer',
          model,
          qualityMode: 'pro',
          status: 'idle',
        },
        id: 'node-1',
        position: { x: 0, y: 0 },
        type: 'motionControl',
      },
    ],
  } as never);
  useUIStore.setState({ selectedNodeId: 'node-1' });
  renderWithMessages(<GeometryNodeInspector />);
}

describe('GeometryNodeInspector motion control', () => {
  it.each([
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_MOTION_CONTROL, 1],
    [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4, 0],
  ])('shows only the transfer options %s reads', (model, count) => {
    renderInspector(model);

    expect(screen.getAllByText('Quality')).toHaveLength(1);
    expect(screen.queryAllByText('Character orientation')).toHaveLength(count);
    expect(screen.queryAllByText('Keep original sound')).toHaveLength(count);
  });
});
