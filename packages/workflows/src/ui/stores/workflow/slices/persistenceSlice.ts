import { readRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  EdgeStyle,
  NodeType,
  ValidationResult,
  WorkflowFile,
  WorkflowNode,
  WorkflowNodeData,
  WorkflowRefNodeData,
} from '@genfeedai/contracts/types';
import { NODE_DEFINITIONS } from '@genfeedai/contracts/types';
import { videoResolutionError } from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import type { StateCreator } from 'zustand';
import { getConnectedInputsForNode, getUpstreamNodeIds } from '../../../lib';
import {
  hasRecordEdgeStyle,
  resolveGraphEdgeStyle,
} from '../../edgeStyleMirror';
import { propagateExistingOutputs } from '../helpers/propagation';
import type { WorkflowData, WorkflowStore, WorkflowSummary } from '../types';
import { getWorkflowPersistence } from '../workflowPersistence';

/**
 * Fill in missing node fields without choosing a new video model or resolution.
 */
function hydrateWorkflowNodes(nodes: WorkflowNode[]): WorkflowNode[] {
  return nodes.map((node) => {
    const nodeDef = NODE_DEFINITIONS[node.type as NodeType];
    if (!nodeDef) return node;
    const defaults: Record<string, unknown> = { ...nodeDef.defaultData };
    // Legacy video nodes can omit model or resolution. Loading one must not
    // silently select the current model or upgrade the saved render to 2K.
    if (node.type === 'videoGen') {
      delete defaults.model;
      delete defaults.resolution;
    }

    return {
      ...node,
      data: {
        ...defaults,
        ...node.data,
      } as WorkflowNodeData,
    };
  });
}

export interface PersistenceSlice {
  loadWorkflow: (workflow: WorkflowFile) => void;
  clearWorkflow: () => void;
  exportWorkflow: () => WorkflowFile;
  saveWorkflow: (signal?: AbortSignal) => Promise<WorkflowData>;
  loadWorkflowById: (id: string, signal?: AbortSignal) => Promise<void>;
  listWorkflows: (signal?: AbortSignal) => Promise<WorkflowSummary[]>;
  deleteWorkflow: (id: string, signal?: AbortSignal) => Promise<void>;
  duplicateWorkflowApi: (
    id: string,
    signal?: AbortSignal,
  ) => Promise<WorkflowData>;
  createNewWorkflow: (signal?: AbortSignal) => Promise<string>;
  setWorkflowName: (name: string) => void;
  getNodeById: (id: string) => WorkflowNode | undefined;
  getConnectedInputs: (nodeId: string) => Map<string, string | string[]>;
  getConnectedNodeIds: (nodeIds: string[]) => string[];
  validateWorkflow: () => ValidationResult;
  setDirty: (dirty: boolean) => void;
  getNodesWithComments: () => WorkflowNode[];
  markCommentViewed: (nodeId: string) => void;
  setNavigationTarget: (nodeId: string | null) => void;
  getUnviewedCommentCount: () => number;
}

export const createPersistenceSlice: StateCreator<
  WorkflowStore,
  [],
  [],
  PersistenceSlice
> = (set, get) => ({
  clearWorkflow: () => {
    set({
      edges: [],
      groups: [],
      isDirty: false,
      nodes: [],
      selectedNodeIds: [],
      workflowId: null,
      workflowName: 'Untitled Workflow',
    });
  },

  createNewWorkflow: async (signal) => {
    const { edgeStyle } = get();

    const workflow = await getWorkflowPersistence().create(
      {
        edgeStyle,
        edges: [],
        groups: [],
        label: 'Untitled Workflow',
        nodes: [],
      },
      signal,
    );

    set({
      edges: [],
      groups: [],
      isDirty: false,
      nodes: [],
      selectedNodeIds: [],
      workflowId: workflow.id,
      workflowName: workflow.label,
    });

    return workflow.id;
  },

  deleteWorkflow: async (id, signal) => {
    await getWorkflowPersistence().delete(id, signal);

    const { workflowId } = get();
    if (workflowId === id) {
      set({
        edges: [],
        isDirty: false,
        nodes: [],
        workflowId: null,
        workflowName: 'Untitled Workflow',
      });
    }
  },

  duplicateWorkflowApi: (id, signal) =>
    getWorkflowPersistence().duplicate(id, signal),

  exportWorkflow: () => {
    const { nodes, edges, edgeStyle, workflowName, groups } = get();
    return {
      createdAt: new Date().toISOString(),
      description: '',
      edgeStyle,
      edges,
      groups,
      name: workflowName,
      nodes,
      updatedAt: new Date().toISOString(),
      version: 1,
    };
  },

  getConnectedInputs: (nodeId) => {
    const { nodes, edges } = get();
    return getConnectedInputsForNode(nodeId, nodes, edges);
  },

  getConnectedNodeIds: (nodeIds) => {
    const { edges } = get();
    return getUpstreamNodeIds(nodeIds, edges);
  },

  getNodeById: (id) => {
    return get().nodes.find((node) => node.id === id);
  },

  getNodesWithComments: () => {
    const { nodes } = get();
    return nodes
      .filter((node) => {
        const data = node.data as WorkflowNodeData;
        return data.comment?.trim();
      })
      .sort((a, b) => {
        if (Math.abs(a.position.y - b.position.y) < 50) {
          return a.position.x - b.position.x;
        }
        return a.position.y - b.position.y;
      });
  },

  getUnviewedCommentCount: () => {
    const { nodes, viewedCommentIds } = get();
    return nodes.filter((node) => {
      const data = node.data as WorkflowNodeData;
      return data.comment?.trim() && !viewedCommentIds.has(node.id);
    }).length;
  },

  listWorkflows: (signal) => getWorkflowPersistence().getAll(undefined, signal),
  loadWorkflow: (workflow) => {
    const hydratedNodes = hydrateWorkflowNodes(workflow.nodes);
    const resolvedEdgeStyle = resolveGraphEdgeStyle(workflow.edgeStyle);
    const edges = hasRecordEdgeStyle(workflow.edgeStyle)
      ? workflow.edges
      : workflow.edges.map((edge) => ({
          ...edge,
          type: resolvedEdgeStyle,
        }));

    set({
      edgeStyle: resolvedEdgeStyle,
      edges,
      groups: workflow.groups ?? [],
      isDirty: true,
      nodes: hydratedNodes,
      selectedNodeIds: [],
      workflowId: null,
      workflowName: workflow.name,
    });

    // Propagate existing outputs to downstream nodes after load
    propagateExistingOutputs(hydratedNodes, get().propagateOutputsDownstream);

    // Propagation after load is idempotent; don't trigger save cycle
    set({ isDirty: false });
  },

  loadWorkflowById: async (id, signal) => {
    set({ isLoading: true });

    try {
      const workflow = await getWorkflowPersistence().getById(id, signal);

      // Reuse loadWorkflow's hydrate → normalize → cost → propagate pipeline,
      // then override only the id/dirty/loading state it can't know about.
      get().loadWorkflow({
        description: '',
        edgeStyle: workflow.edgeStyle as EdgeStyle,
        edges: workflow.edges,
        groups: workflow.groups ?? [],
        name: workflow.label,
        nodes: workflow.nodes,
        version: 1,
      });

      set({
        isDirty: false,
        isLoading: false,
        workflowId: workflow.id,
      });
    } catch (error) {
      set({ isLoading: false });
      throw error;
    }
  },

  markCommentViewed: (nodeId: string) => {
    set((state) => {
      const newSet = new Set(state.viewedCommentIds);
      newSet.add(nodeId);
      return { viewedCommentIds: newSet };
    });
  },

  saveWorkflow: async (signal) => {
    const { nodes, edges, edgeStyle, workflowName, workflowId, groups } = get();
    set({ isSaving: true });

    try {
      const input = {
        edgeStyle,
        edges,
        groups,
        label: workflowName,
        nodes,
      };

      const workflow = workflowId
        ? await getWorkflowPersistence().update(workflowId, input, signal)
        : await getWorkflowPersistence().create(input, signal);

      set({
        isDirty: false,
        isSaving: false,
        workflowId: workflow.id,
      });

      return workflow;
    } catch (error) {
      set({ isSaving: false });
      throw error;
    }
  },

  setDirty: (dirty) => {
    set({ isDirty: dirty });
  },

  setNavigationTarget: (nodeId: string | null) => {
    set({ navigationTargetId: nodeId });
  },

  setWorkflowName: (name) => {
    set({ isDirty: true, workflowName: name });
  },

  validateWorkflow: () => {
    const { nodes, edges } = get();
    const errors: {
      nodeId: string;
      message: string;
      severity: 'error' | 'warning';
    }[] = [];
    const warnings: {
      nodeId: string;
      message: string;
      severity: 'error' | 'warning';
    }[] = [];

    if (nodes.length === 0) {
      errors.push({
        message: 'Workflow is empty - add some nodes first',
        nodeId: '',
        severity: 'error',
      });
      return { errors, isValid: false, warnings };
    }

    if (edges.length === 0 && nodes.length > 1) {
      errors.push({
        message: 'No connections - connect your nodes together',
        nodeId: '',
        severity: 'error',
      });
      return { errors, isValid: false, warnings };
    }

    const hasNodeOutput = (node: WorkflowNode): boolean => {
      const data = node.data as WorkflowNodeData & {
        prompt?: string;
        image?: string;
        video?: string;
        audio?: string;
        outputImage?: string;
        outputVideo?: string;
        outputText?: string;
      };

      switch (node.type as NodeType) {
        case 'prompt':
          return Boolean(data.prompt?.trim());
        case 'imageInput':
          return Boolean(data.image);
        case 'videoInput':
          return Boolean(data.video);
        case 'audioInput':
          return Boolean(data.audio);
        default:
          return true;
      }
    };

    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const incomingEdgesByTarget = new Map<string, typeof edges>();
    for (const edge of edges) {
      const incomingEdges = incomingEdgesByTarget.get(edge.target) ?? [];
      incomingEdges.push(edge);
      incomingEdgesByTarget.set(edge.target, incomingEdges);
    }

    for (const node of nodes) {
      if (node.data.actionId === 'videoGen') {
        const params = readRecord(node.data.parameters);
        if (typeof params.model === 'string') {
          const message = videoResolutionError(
            { key: params.model },
            params.resolution,
          );
          if (message)
            errors.push({ nodeId: node.id, message, severity: 'error' });
        }
      }
      const nodeDef = NODE_DEFINITIONS[node.type as NodeType];
      if (!nodeDef) continue;

      const incomingEdges = incomingEdgesByTarget.get(node.id) ?? [];
      const incomingEdgesByHandle = new Map<
        string | null | undefined,
        (typeof incomingEdges)[number]
      >();
      for (const edge of incomingEdges) {
        if (!incomingEdgesByHandle.has(edge.targetHandle)) {
          incomingEdgesByHandle.set(edge.targetHandle, edge);
        }
      }

      for (const input of nodeDef.inputs) {
        if (input.required) {
          const connectionEdge = incomingEdgesByHandle.get(input.id);
          if (!connectionEdge) {
            errors.push({
              message: `Missing required input: ${input.label}`,
              nodeId: node.id,
              severity: 'error',
            });
          } else {
            const sourceNode = nodesById.get(connectionEdge.source);
            if (sourceNode && !hasNodeOutput(sourceNode)) {
              errors.push({
                message: `${(sourceNode.data as WorkflowNodeData).label} is empty`,
                nodeId: sourceNode.id,
                severity: 'error',
              });
            }
          }
        }
      }
    }

    const visited = new Set<string>();
    const recStack = new Set<string>();

    function hasCycle(nodeId: string): boolean {
      if (recStack.has(nodeId)) return true;
      if (visited.has(nodeId)) return false;

      visited.add(nodeId);
      recStack.add(nodeId);

      const outgoing = edges.filter((e) => e.source === nodeId);
      for (const edge of outgoing) {
        if (hasCycle(edge.target)) return true;
      }

      recStack.delete(nodeId);
      return false;
    }

    for (const node of nodes) {
      if (hasCycle(node.id)) {
        errors.push({
          message: 'Workflow contains a cycle',
          nodeId: node.id,
          severity: 'error',
        });
        break;
      }
    }

    for (const node of nodes) {
      if (node.type === 'workflowRef') {
        const refData = node.data as WorkflowRefNodeData;
        if (!refData.referencedWorkflowId) {
          errors.push({
            message: 'Subworkflow node must reference a workflow',
            nodeId: node.id,
            severity: 'error',
          });
        } else if (!refData.cachedInterface) {
          warnings.push({
            message:
              'Subworkflow interface not loaded - refresh to update handles',
            nodeId: node.id,
            severity: 'warning',
          });
        }
      }
    }

    return {
      errors,
      isValid: errors.length === 0,
      warnings,
    };
  },
});
