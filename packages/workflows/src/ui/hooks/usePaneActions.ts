import { useReactFlow } from '@xyflow/react';
import { useCallback } from 'react';
import { getLayoutedNodes } from '../lib/autoLayout';
import { FIT_PADDING } from '../lib/fitPadding';
import { useSettingsStore } from '../stores/settingsStore';
import {
  catalogEntryForNodeType,
  useAddCatalogNode,
} from './useAddCatalogNode';

export function usePaneActions() {
  const addCatalogNode = useAddCatalogNode();
  const reactFlow = useReactFlow();

  const addNodeAtPosition = useCallback(
    (type: string, screenX: number, screenY: number) => {
      const position = reactFlow.screenToFlowPosition({
        x: screenX,
        y: screenY,
      });
      addCatalogNode(catalogEntryForNodeType(type), position);
    },
    [addCatalogNode, reactFlow],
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

      // React Flow queues this behind setNodes, so it fits the new positions
      void reactFlow.fitView({ padding: FIT_PADDING.graph });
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
