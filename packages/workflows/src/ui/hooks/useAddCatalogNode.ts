import { getActionDefinition } from '@genfeedai/actions';
import type { NodeType } from '@genfeedai/contracts/types';
import { type NodeTypes, useReactFlow, type XYPosition } from '@xyflow/react';
import { useCallback } from 'react';
import { hasEditorNodeType } from '../../nodes/action-node-persistence';
import type { WorkflowNodeTransferPayload } from '../lib/paletteTransfer';
import { useWorkflowUIConfig } from '../provider/WorkflowUIProvider';
import { useWorkflowStore } from '../stores/workflow';
import { selectAddNode } from '../stores/workflow/selectors';

export type CatalogNodeEntry = Pick<
  WorkflowNodeTransferPayload,
  'actionId' | 'label' | 'type'
>;

/**
 * The catalog entry for a registered node type. A product action becomes a
 * `genfeedAction`, the only action node every canvas can draw, unless it has
 * its own editor node.
 */
export function catalogEntryForNodeType(nodeType: string): CatalogNodeEntry {
  const action = getActionDefinition(nodeType);
  if (!action) return { label: nodeType, type: nodeType };

  return {
    actionId: action.id,
    label: action.label,
    type: hasEditorNodeType(action.id) ? action.id : 'genfeedAction',
  };
}

/** Whether a canvas with these node components can add and draw the node type. */
export function canAddNodeType(
  nodeTypes: NodeTypes,
  nodeType: string,
): boolean {
  const { actionId, type } = catalogEntryForNodeType(nodeType);
  if (!Object.hasOwn(nodeTypes, type)) return false;

  return (
    type !== 'genfeedAction' ||
    (actionId !== undefined &&
      getActionDefinition(actionId)?.visibility === 'workflow')
  );
}

/** Centre of the canvas pane in flow coordinates, or the window centre. */
function useCanvasCentre() {
  const reactFlow = useReactFlow();

  return useCallback((): XYPosition => {
    const pane = document.querySelector('.react-flow')?.getBoundingClientRect();
    const screenPosition = pane
      ? { x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 };

    return reactFlow.screenToFlowPosition(screenPosition);
  }, [reactFlow]);
}

/**
 * Adds a catalog entry (an engine primitive or a `genfeedAction`) to the
 * canvas. Shared by every way to add a node so they all
 * apply the same action validation and parameter defaults.
 */
export function useAddCatalogNode() {
  const addNode = useWorkflowStore(selectAddNode);
  const { actionParameterDefaults } = useWorkflowUIConfig();
  const getCanvasCentre = useCanvasCentre();

  return useCallback(
    (entry: CatalogNodeEntry, position?: XYPosition): string | null => {
      if (entry.type === 'genfeedAction') {
        const action = entry.actionId
          ? getActionDefinition(entry.actionId)
          : undefined;
        if (action?.visibility !== 'workflow') return null;
      }

      const nodeId = addNode(
        entry.type as NodeType,
        position ?? getCanvasCentre(),
      );
      if (!nodeId) return null;

      if (entry.actionId) {
        useWorkflowStore.getState().updateNodeData(nodeId, {
          actionId: entry.actionId,
          label: entry.label,
          parameters: actionParameterDefaults?.(entry.actionId) ?? {},
        });
      }

      return nodeId;
    },
    [actionParameterDefaults, addNode, getCanvasCentre],
  );
}
