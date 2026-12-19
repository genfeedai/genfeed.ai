import type { NodeType } from '@genfeedai/contracts/types';
import { useReactFlow } from '@xyflow/react';
import { useCallback, useEffect, useRef } from 'react';
import { getLayoutedNodes } from '../lib/autoLayout';
import { FIT_PADDING } from '../lib/fitPadding';
import { useSettingsStore } from '../stores/settingsStore';
import { useWorkflowStore } from '../stores/workflow';
import { selectAddNode } from '../stores/workflow/selectors';

export function usePaneActions() {
  const addNode = useWorkflowStore(selectAddNode);
  const reactFlow = useReactFlow();
  const fitViewTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // use-effect-audit: ignore releases the pending fit timer on unmount
  useEffect(() => () => clearTimeout(fitViewTimer.current), []);

  const addNodeAtPosition = useCallback(
    (type: string, screenX: number, screenY: number) => {
      const position = reactFlow.screenToFlowPosition({
        x: screenX,
        y: screenY,
      });
      addNode(type as NodeType, position);
    },
    [addNode, reactFlow],
  );

  const selectAll = useCallback(() => {
    reactFlow.setNodes((nds) =>
      nds.map((node) => ({
        ...node,
        selected: true,
      })),
    );
  }, [reactFlow]);

  const fitView = useCallback(() => {
    void reactFlow.fitView({ padding: FIT_PADDING.graph });
  }, [reactFlow]);

  const autoLayout = useCallback(
    (direction: 'TB' | 'LR' = 'LR') => {
      const edgeStyle = useSettingsStore.getState().edgeStyle;
      // Use React Flow's internal nodes which have measured dimensions populated
      const currentNodes = reactFlow.getNodes();
      const currentEdges = reactFlow.getEdges();
      const layoutedNodes = getLayoutedNodes(currentNodes, currentEdges, {
        direction,
      });
      reactFlow.setNodes(layoutedNodes);

      // Normalize all edges to use consistent style
      reactFlow.setEdges((eds) =>
        eds.map((edge) => ({
          ...edge,
          type: edgeStyle,
        })),
      );

      // Fit view after layout with a small delay to allow DOM update
      clearTimeout(fitViewTimer.current);
      fitViewTimer.current = setTimeout(() => {
        void reactFlow.fitView({ padding: FIT_PADDING.graph });
      }, 50);
    },
    [reactFlow],
  );

  return {
    addNodeAtPosition,
    autoLayout,
    fitView,
    selectAll,
  };
}
