import type { WorkflowStore } from './types';

/**
 * Stable Zustand Selectors
 *
 * Pre-defined selectors to avoid inline function recreation in components.
 * Using stable selector references prevents unnecessary re-subscriptions
 * and improves React Flow performance.
 *
 * Usage:
 *   import { selectNodes, selectUpdateNodeData } from '../stores/workflow/selectors';
 *   const nodes = useWorkflowStore(selectNodes);
 *   const updateNodeData = useWorkflowStore(selectUpdateNodeData);
 */

/** Select all nodes */
export const selectNodes = (state: WorkflowStore) => state.nodes;

/** Select all edges */
export const selectEdges = (state: WorkflowStore) => state.edges;

/** Select workflow name */
export const selectWorkflowName = (state: WorkflowStore) => state.workflowName;

/** Select workflow ID */
export const selectWorkflowId = (state: WorkflowStore) => state.workflowId;

/** Select dirty state */
export const selectIsDirty = (state: WorkflowStore) => state.isDirty;

/** Select saving state */
export const selectIsSaving = (state: WorkflowStore) => state.isSaving;

/** Select updateNodeData action */
export const selectUpdateNodeData = (state: WorkflowStore) =>
  state.updateNodeData;

/** Select addNode action */
export const selectAddNode = (state: WorkflowStore) => state.addNode;

/** Select removeNode action */
export const selectRemoveNode = (state: WorkflowStore) => state.removeNode;

/** Select duplicateNode action */
export const selectDuplicateNode = (state: WorkflowStore) =>
  state.duplicateNode;

/** Select setSelectedNodeIds action */
export const selectSetSelectedNodeIds = (state: WorkflowStore) =>
  state.setSelectedNodeIds;

/** Select toggleNodeLock action */
export const selectToggleNodeLock = (state: WorkflowStore) =>
  state.toggleNodeLock;

/** Select createGroup action */
export const selectCreateGroup = (state: WorkflowStore) => state.createGroup;
