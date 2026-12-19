'use client';

import type {
  AnnotationNodeData,
  MotionControlNodeData,
} from '@genfeedai/contracts/types';
import { readShapes } from '../../engine/utils/geometry';
import { useUIStore } from '../stores/uiStore';
import { useWorkflowStore } from '../stores/workflow';
import { coerceControlValue } from './controlValues';
import GroupedControls from './GroupedControls';
import { useGeometryEditorStore } from './geometryEditorStore';
import {
  useAnnotationControlGroups,
  useMotionControlGroups,
} from './nodeControlGroups';
import { useNodeImage } from './useNodeImage';

/**
 * The settings of the selected motion-control or annotation node, for the host app's side panel.
 * Renders nothing for any other node.
 */
export default function GeometryNodeInspector() {
  const selectedNodeId = useUIStore((state) => state.selectedNodeId);
  const node = useWorkflowStore((state) =>
    selectedNodeId
      ? state.nodes.find((candidate) => candidate.id === selectedNodeId)
      : undefined,
  );
  if (node?.type === 'motionControl') {
    return <MotionInspector nodeId={node.id} />;
  }
  if (node?.type === 'annotation') {
    return <AnnotationInspector nodeId={node.id} />;
  }
  return null;
}

function MotionInspector({ nodeId }: { nodeId: string }) {
  const data = useWorkflowStore(
    (state) =>
      state.nodes.find((node) => node.id === nodeId)?.data as
        | Partial<MotionControlNodeData>
        | undefined,
  );
  const updateNodeData = useWorkflowStore((state) => state.updateNodeData);
  const openEditor = useGeometryEditorStore((state) => state.openEditor);
  const hasAttemptedRun = useGeometryEditorStore(
    (state) => state.hasAttemptedRun,
  );
  const hasImage = useNodeImage(nodeId) !== null;
  const values = data ?? {};
  const { groups } = useMotionControlGroups({
    data: values,
    hasAttemptedRun,
    hasImage,
    onEditTrajectory: () => openEditor({ mode: 'trajectory', nodeId }),
    scope: 'inspector',
  });

  return (
    <GroupedControls
      groups={groups}
      idPrefix={`inspector-${nodeId}-`}
      onChange={(field, value) =>
        updateNodeData<MotionControlNodeData>(nodeId, {
          [field]: coerceControlValue(field, value),
        })
      }
      values={values}
    />
  );
}

function AnnotationInspector({ nodeId }: { nodeId: string }) {
  const annotations = useWorkflowStore(
    (state) =>
      (
        state.nodes.find((node) => node.id === nodeId)?.data as
          | Partial<AnnotationNodeData>
          | undefined
      )?.annotations,
  );
  const openEditor = useGeometryEditorStore((state) => state.openEditor);
  const hasImage = useNodeImage(nodeId) !== null;
  const { groups } = useAnnotationControlGroups({
    annotations: readShapes(annotations),
    hasImage,
    onEdit: () => openEditor({ mode: 'annotation', nodeId }),
    scope: 'inspector',
  });

  return (
    <GroupedControls
      groups={groups}
      idPrefix={`inspector-${nodeId}-`}
      onChange={() => undefined}
      values={{}}
    />
  );
}
