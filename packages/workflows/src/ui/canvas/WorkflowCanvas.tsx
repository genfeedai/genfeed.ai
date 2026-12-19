'use client';

import {
  Background,
  BackgroundVariant,
  type Connection,
  ConnectionMode,
  type EdgeChangeset,
  type EdgeTypes,
  type FitViewOptions,
  MiniMap,
  type Node,
  type NodeChangeset,
  type NodeTypes,
  type OnConnectEnd,
  ReactFlow,
  SelectionMode,
  useReactFlow,
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '@xyflow/react/dist/style.css';

import type {
  ImageGenNodeData,
  NodeType,
  VideoGenNodeData,
  WorkflowEdge,
  WorkflowNode,
} from '@genfeedai/contracts/types';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@genfeedai/ui/primitives/context-menu';
import { ContextMenuItems } from '../components/context-menu/ContextMenuItems';
import { GlobalImageHistory } from '../components/GlobalImageHistory';
import { MultiSelectToolbar } from '../components/MultiSelectToolbar';
import { useAddCatalogNode } from '../hooks/useAddCatalogNode';
import { useCanvasKeyboardShortcuts } from '../hooks/useCanvasKeyboardShortcuts';
import { useContextMenu } from '../hooks/useContextMenu';
import { useFitUntilTouched } from '../hooks/useFitUntilTouched';
import {
  createIdLookup,
  filterItemsByIdLookup,
  isEventFromHandle,
  supportsImageInput,
} from '../lib';
import {
  decodeWorkflowNodeTransfer,
  WORKFLOW_NODE_TRANSFER_TYPE,
} from '../lib/paletteTransfer';
import { resolveWorkflowNodeDefinition } from '../lib/workflowNodeHandles';
import { nodeTypes as defaultNodeTypes } from '../nodes';
import { NodeDetailModal } from '../nodes/NodeDetailModal';
import { useContextMenuStore } from '../stores/contextMenuStore';
import { useExecutionStore } from '../stores/execution';
import { useSettingsStore } from '../stores/settingsStore';
import { useUIStore } from '../stores/uiStore';
import { useWorkflowStore } from '../stores/workflow';
import { getHandleType } from '../stores/workflow/helpers/nodeHelpers';
import { CanvasControls } from './CanvasControls';
import { ConnectionDropMenu } from './ConnectionDropMenu';
import { EditableEdge } from './EditableEdge';
import { GroupOverlay } from './GroupOverlay';
import { HelperLines } from './HelperLines';
import { NodeSearch } from './NodeSearch';
import { ReferenceEdge } from './ReferenceEdge';
import { ShortcutHelpModal } from './ShortcutHelpModal';

const DEFAULT_NODE_COLOR = 'hsl(var(--muted-foreground))';

function getEdgeDataType(
  edge: WorkflowEdge,
  nodeMap: Map<string, WorkflowNode>,
): string | null {
  const sourceNode = nodeMap.get(edge.source);
  if (!sourceNode) return null;

  const nodeDef = resolveWorkflowNodeDefinition(
    sourceNode.type,
    sourceNode.data,
  );
  if (!nodeDef) return null;

  const sourceHandle = nodeDef.outputs.find((h) => h.id === edge.sourceHandle);
  return sourceHandle?.type ?? null;
}

const edgeTypesMap: EdgeTypes = {
  bezier: EditableEdge,
  default: EditableEdge,
  reference: ReferenceEdge,
};

const MINIMAP_HIDE_DELAY = 1500;

// The tool row ends about 48px below the canvas top; the run bar starts about
// 68px above its bottom. The first fit keeps nodes between them, so titles stay
// readable and a node's own buttons stay clickable.
function getFitViewOptions(
  hasCanvasTools: boolean,
  hasBottomBar: boolean,
): FitViewOptions {
  return {
    padding: {
      bottom: hasBottomBar ? '88px' : 0.1,
      top: hasCanvasTools ? '72px' : 0.1,
      x: 0.1,
    },
  };
}

interface StyledWorkflowEdgesOptions {
  activeNodeExecutions: ReturnType<
    typeof useExecutionStore.getState
  >['activeNodeExecutions'];
  currentNodeId: string | null;
  edges: WorkflowEdge[];
  executingNodeIds: string[];
  hasActiveNodeExecutions: boolean;
  highlightedNodeIds: string[];
  isRunning: boolean;
  nodes: WorkflowNode[];
}

function useStyledWorkflowEdges({
  activeNodeExecutions,
  currentNodeId,
  edges,
  executingNodeIds,
  hasActiveNodeExecutions,
  highlightedNodeIds,
  isRunning,
  nodes,
}: StyledWorkflowEdgesOptions) {
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const isEdgeTargetingDisabledInput = useCallback(
    (edge: WorkflowEdge): boolean => {
      const targetNode = nodeMap.get(edge.target);
      if (!targetNode) return false;

      if (targetNode.type === 'imageGen' && edge.targetHandle === 'images') {
        const nodeData = targetNode.data as ImageGenNodeData;
        return !supportsImageInput(nodeData?.selectedModel?.inputSchema);
      }

      if (
        targetNode.type === 'videoGen' &&
        (edge.targetHandle === 'image' || edge.targetHandle === 'lastFrame')
      ) {
        const nodeData = targetNode.data as VideoGenNodeData;
        return !supportsImageInput(nodeData?.selectedModel?.inputSchema);
      }

      return false;
    },
    [nodeMap],
  );

  const styledEdges = useMemo(() => {
    const executionScope =
      executingNodeIds.length > 0 ? new Set(executingNodeIds) : null;
    const highlightedSet =
      highlightedNodeIds.length > 0 ? new Set(highlightedNodeIds) : null;

    return edges.map((edge) => {
      const dataType = getEdgeDataType(edge, nodeMap);
      const typeClass = dataType ? `edge-${dataType}` : '';
      const isDisabledTarget = isEdgeTargetingDisabledInput(edge);
      const enrichedData = { ...edge.data, dataType };

      if (!isRunning && hasActiveNodeExecutions) {
        const isActiveEdge =
          activeNodeExecutions.has(edge.source) ||
          activeNodeExecutions.has(edge.target);

        if (isActiveEdge && !isDisabledTarget) {
          return {
            ...edge,
            animated: false,
            className: `${typeClass} executing`.trim(),
            data: enrichedData,
          };
        }
      }

      if (isRunning) {
        const isInExecutionScope =
          !executionScope ||
          executionScope.has(edge.source) ||
          executionScope.has(edge.target);
        const isExecutingEdge =
          currentNodeId &&
          (edge.source === currentNodeId || edge.target === currentNodeId);

        if (isDisabledTarget) {
          return {
            ...edge,
            animated: false,
            className: `${typeClass} edge-disabled`.trim(),
            data: enrichedData,
          };
        }

        if (!isInExecutionScope) {
          return {
            ...edge,
            animated: false,
            className: typeClass,
            data: enrichedData,
          };
        }

        return {
          ...edge,
          animated: false,
          className:
            `${typeClass} ${isExecutingEdge ? 'executing' : 'active-pipe'}`.trim(),
          data: enrichedData,
        };
      }

      if (isDisabledTarget) {
        return {
          ...edge,
          className: `${typeClass} edge-disabled`.trim(),
          data: enrichedData,
        };
      }

      if (highlightedSet) {
        const isConnected =
          highlightedSet.has(edge.source) && highlightedSet.has(edge.target);
        return {
          ...edge,
          className:
            `${typeClass} ${isConnected ? 'highlighted' : 'dimmed'}`.trim(),
          data: enrichedData,
        };
      }

      return {
        ...edge,
        className: typeClass,
        data: enrichedData,
      };
    });
  }, [
    edges,
    nodeMap,
    highlightedNodeIds,
    isRunning,
    currentNodeId,
    executingNodeIds,
    activeNodeExecutions,
    hasActiveNodeExecutions,
    isEdgeTargetingDisabledInput,
  ]);

  return { nodeMap, styledEdges };
}

function useSelectionHighlight({
  getConnectedNodeIds,
  selectedNodeIds,
  setHighlightedNodeIds,
}: {
  getConnectedNodeIds: (ids: string[]) => string[];
  selectedNodeIds: string[];
  setHighlightedNodeIds: (ids: string[]) => void;
}) {
  // use-effect-audit: ignore mirrors the selection into the canvas highlight store
  useEffect(() => {
    if (selectedNodeIds.length === 0) {
      setHighlightedNodeIds([]);
      return;
    }

    setHighlightedNodeIds(getConnectedNodeIds(selectedNodeIds));
  }, [selectedNodeIds, getConnectedNodeIds, setHighlightedNodeIds]);
}

function useMinimapVisibility(showMinimap: boolean) {
  const [isMinimapVisible, setIsMinimapVisible] = useState(false);
  const hideTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const handleMoveStart = useCallback(() => {
    if (!showMinimap) return;
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current);
      hideTimeoutRef.current = null;
    }
    setIsMinimapVisible(true);
  }, [showMinimap]);

  const handleMoveEnd = useCallback(() => {
    if (!showMinimap) return;
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current);
    }
    hideTimeoutRef.current = setTimeout(() => {
      setIsMinimapVisible(false);
      hideTimeoutRef.current = null;
    }, MINIMAP_HIDE_DELAY);
  }, [showMinimap]);

  // use-effect-audit: ignore clears the hide timer on unmount
  useEffect(() => {
    return () => {
      if (hideTimeoutRef.current) {
        clearTimeout(hideTimeoutRef.current);
      }
    };
  }, []);

  return { handleMoveEnd, handleMoveStart, isMinimapVisible };
}

interface WorkflowCanvasHandlersOptions {
  addNode: ReturnType<typeof useWorkflowStore.getState>['addNode'];
  createGroup: ReturnType<typeof useWorkflowStore.getState>['createGroup'];
  deleteGroup: ReturnType<typeof useWorkflowStore.getState>['deleteGroup'];
  edges: WorkflowEdge[];
  findCompatibleHandle: (
    sourceNodeId: string,
    sourceHandleId: string,
    targetNodeId: string,
  ) => string | null;
  groups: ReturnType<typeof useWorkflowStore.getState>['groups'];
  isValidConnection: (connection: Connection) => boolean;
  nodeMap: Map<string, WorkflowNode>;
  nodes: WorkflowNode[];
  onConnect: ReturnType<typeof useWorkflowStore.getState>['onConnect'];
  onEdgesChange: ReturnType<typeof useWorkflowStore.getState>['onEdgesChange'];
  onNodesChange: ReturnType<typeof useWorkflowStore.getState>['onNodesChange'];
  openConnectionDropMenu: ReturnType<
    typeof useUIStore.getState
  >['openConnectionDropMenu'];
  openEdgeMenu: (edgeId: string, x: number, y: number) => void;
  openModal: ReturnType<typeof useUIStore.getState>['openModal'];
  openNodeMenu: (nodeId: string, x: number, y: number) => void;
  openPaneMenu: (x: number, y: number) => void;
  openSelectionMenu: (nodeIds: string[], x: number, y: number) => void;
  reactFlow: ReturnType<typeof useReactFlow>;
  selectEdge: (id: string | null) => void;
  selectedNodeIds: string[];
  selectNode: (id: string | null) => void;
  setDraggingNodeId: (id: string | null) => void;
  setSelectedNodeIds: (ids: string[]) => void;
  toggleNodeLock: (id: string) => void;
  unlockAllNodes: () => void;
}

function useWorkflowCanvasHandlers({
  addNode,
  createGroup,
  deleteGroup,
  edges,
  findCompatibleHandle,
  groups,
  isValidConnection,
  nodeMap,
  nodes,
  onConnect,
  onEdgesChange,
  onNodesChange,
  openConnectionDropMenu,
  openEdgeMenu,
  openModal,
  openNodeMenu,
  openPaneMenu,
  openSelectionMenu,
  reactFlow,
  selectEdge,
  selectedNodeIds,
  selectNode,
  setDraggingNodeId,
  setSelectedNodeIds,
  toggleNodeLock,
  unlockAllNodes,
}: WorkflowCanvasHandlersOptions) {
  const addCatalogNode = useAddCatalogNode();
  const selectedNodeIdLookup = useMemo(
    () => createIdLookup(selectedNodeIds),
    [selectedNodeIds],
  );

  const openShortcutHelp = useCallback(
    () => openModal('shortcutHelp'),
    [openModal],
  );
  const openNodeSearch = useCallback(
    () => openModal('nodeSearch'),
    [openModal],
  );

  const deleteSelectedElements = useCallback(() => {
    const nodesToDelete = filterItemsByIdLookup(nodes, selectedNodeIdLookup);
    const edgesToDelete = edges.filter((e) => e.selected);
    if (nodesToDelete.length > 0) {
      onNodesChange(
        nodesToDelete.map((n) => ({ id: n.id, type: 'remove' as const })),
      );
    }
    if (edgesToDelete.length > 0) {
      onEdgesChange(
        edgesToDelete.map((e) => ({ id: e.id, type: 'remove' as const })),
      );
    }
  }, [nodes, edges, selectedNodeIdLookup, onNodesChange, onEdgesChange]);

  useCanvasKeyboardShortcuts({
    addNode,
    createGroup,
    deleteGroup,
    deleteSelectedElements,
    fitView: reactFlow.fitView,
    groups,
    nodes,
    openNodeSearch,
    openShortcutHelp,
    selectedNodeIds,
    toggleNodeLock,
    unlockAllNodes,
  });

  const handleNodeClick = useCallback(
    (event: React.MouseEvent, node: WorkflowNode) => {
      // A connection drag/click that starts or ends on a handle must never
      // select (and thereby open config for) the node underneath it.
      if (isEventFromHandle(event.target)) {
        return;
      }
      selectNode(node.id);
    },
    [selectNode],
  );

  const handlePaneClick = useCallback(() => {
    selectNode(null);
    selectEdge(null);
    setSelectedNodeIds([]);
  }, [selectNode, selectEdge, setSelectedNodeIds]);

  const handleEdgeClick = useCallback(
    (_event: React.MouseEvent, edge: WorkflowEdge) => {
      selectEdge(edge.id);
    },
    [selectEdge],
  );

  const handleSelectionChange = useCallback(
    ({ nodes: selectedNodes }: { nodes: WorkflowNode[] }) => {
      setSelectedNodeIds(selectedNodes.map((n) => n.id));
    },
    [setSelectedNodeIds],
  );

  // The handlers below only record what was right-clicked. They must not call
  // `preventDefault`: the shared ContextMenu trigger around the canvas opens
  // the menu (and suppresses the browser one) for the same event.
  const handleNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      if (selectedNodeIds.length > 1 && selectedNodeIdLookup.has(node.id)) {
        openSelectionMenu(selectedNodeIds, event.clientX, event.clientY);
      } else {
        openNodeMenu(node.id, event.clientX, event.clientY);
      }
    },
    [selectedNodeIdLookup, selectedNodeIds, openNodeMenu, openSelectionMenu],
  );

  const handleEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edge: WorkflowEdge) => {
      openEdgeMenu(edge.id, event.clientX, event.clientY);
    },
    [openEdgeMenu],
  );

  const handlePaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      openPaneMenu(event.clientX, event.clientY);
    },
    [openPaneMenu],
  );

  const handleSelectionContextMenu = useCallback(
    (event: React.MouseEvent, selectedNodes: Node[]) => {
      const nodeIds = selectedNodes.map((n) => n.id);
      openSelectionMenu(nodeIds, event.clientX, event.clientY);
    },
    [openSelectionMenu],
  );

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();

      const historyData = event.dataTransfer.getData(
        'application/history-image',
      );
      if (historyData) {
        try {
          const parsed = JSON.parse(historyData) as {
            image: string;
            prompt?: string;
          };
          const position = reactFlow.screenToFlowPosition({
            x: event.clientX,
            y: event.clientY,
          });
          const nodeId = addNode('imageInput' as NodeType, position);
          if (nodeId && parsed.image) {
            useWorkflowStore
              .getState()
              .updateNodeData(nodeId, { outputImage: parsed.image });
          }
        } catch {
          // Invalid history data
        }
        return;
      }

      const transfer = decodeWorkflowNodeTransfer(
        event.dataTransfer.getData(WORKFLOW_NODE_TRANSFER_TYPE),
      );
      if (!transfer) return;

      addCatalogNode(
        transfer,
        reactFlow.screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        }),
      );
    },
    [addCatalogNode, addNode, reactFlow],
  );

  const handleDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const handleNodeDragStart = useCallback(
    (_event: MouseEvent | TouchEvent, node: Node) => {
      setDraggingNodeId(node.id);
    },
    [setDraggingNodeId],
  );

  const handleNodeDrag = useCallback(
    (_event: MouseEvent | TouchEvent, node: Node) => {
      setDraggingNodeId(node.id);
    },
    [setDraggingNodeId],
  );

  const handleNodeDragStop = useCallback(() => {
    setDraggingNodeId(null);
  }, [setDraggingNodeId]);

  const handleConnectEnd = useCallback<OnConnectEnd>(
    (event, connectionState) => {
      const state = connectionState;
      const sourceNodeId = state.fromNode?.id;
      const sourceHandleId = state.fromHandle?.id;
      if (!sourceNodeId || !sourceHandleId) return;

      const target = event.target as HTMLElement;
      const nodeElement = target.closest('.react-flow__node');

      if (!nodeElement) {
        const sourceNode = nodeMap.get(sourceNodeId);
        if (!sourceNode) return;

        const sourceHandleType = getHandleType(
          sourceNode.type as NodeType,
          sourceHandleId,
          'source',
          sourceNode.data,
        );
        if (!sourceHandleType) return;

        const clientX =
          'clientX' in event
            ? event.clientX
            : (event.touches?.[0]?.clientX ?? 0);
        const clientY =
          'clientY' in event
            ? event.clientY
            : (event.touches?.[0]?.clientY ?? 0);

        openConnectionDropMenu({
          position: reactFlow.screenToFlowPosition({ x: clientX, y: clientY }),
          screenPosition: { x: clientX, y: clientY },
          sourceHandleId,
          sourceHandleType,
          sourceNodeId,
        });
        return;
      }

      const targetNodeId = nodeElement.getAttribute('data-id');
      if (!targetNodeId || targetNodeId === sourceNodeId) return;
      if (target.closest('.react-flow__handle')) return;

      const compatibleHandle = findCompatibleHandle(
        sourceNodeId,
        sourceHandleId,
        targetNodeId,
      );
      if (!compatibleHandle) return;

      onConnect({
        source: sourceNodeId,
        sourceHandle: sourceHandleId,
        target: targetNodeId,
        targetHandle: compatibleHandle,
      });
    },
    [
      findCompatibleHandle,
      nodeMap,
      onConnect,
      openConnectionDropMenu,
      reactFlow,
    ],
  );

  const checkValidConnection = useCallback(
    (connection: Connection | WorkflowEdge): boolean => {
      const conn: Connection = {
        source: connection.source,
        sourceHandle: connection.sourceHandle ?? null,
        target: connection.target,
        targetHandle: connection.targetHandle ?? null,
      };
      return isValidConnection(conn);
    },
    [isValidConnection],
  );

  return {
    checkValidConnection,
    handleConnectEnd,
    handleDragOver,
    handleDrop,
    handleEdgeClick,
    handleEdgeContextMenu,
    handleNodeClick,
    handleNodeContextMenu,
    handleNodeDrag,
    handleNodeDragStart,
    handleNodeDragStop,
    handlePaneClick,
    handlePaneContextMenu,
    handleSelectionChange,
    handleSelectionContextMenu,
  };
}

interface WorkflowCanvasProps {
  /** Override default node types. Pass merged core + cloud nodeTypes here. */
  nodeTypes?: NodeTypes;
  /** Optional callback for download-as-ZIP of selected nodes */
  onDownloadAsZip?: (nodes: WorkflowNode[]) => void;
  /** The run bar floats over the canvas bottom, so fitting leaves room for it. */
  hasBottomBar?: boolean;
  /** App tools float over the canvas top, so fitting leaves room for them. */
  hasCanvasTools?: boolean;
}

export function WorkflowCanvas({
  hasBottomBar = false,
  hasCanvasTools = false,
  nodeTypes: nodeTypesProp,
  onDownloadAsZip,
}: WorkflowCanvasProps = {}) {
  const {
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    onConnect,
    isValidConnection,
    findCompatibleHandle,
    addNode,
    selectedNodeIds,
    setSelectedNodeIds,
    toggleNodeLock,
    createGroup,
    deleteGroup,
    unlockAllNodes,
    groups,
    getConnectedNodeIds,
  } = useWorkflowStore();

  const {
    selectNode,
    selectEdge,
    setHighlightedNodeIds,
    highlightedNodeIds,
    openModal,
    openConnectionDropMenu,
  } = useUIStore();
  const reactFlow = useReactFlow();
  const { edgeStyle, showMinimap } = useSettingsStore();
  const isRunning = useExecutionStore((state) => state.isRunning);
  const currentNodeId = useExecutionStore((state) => state.currentNodeId);
  const executingNodeIds = useExecutionStore((state) => state.executingNodeIds);
  const activeNodeExecutions = useExecutionStore(
    (state) => state.activeNodeExecutions,
  );
  const hasActiveNodeExecutions = useExecutionStore(
    (state) => state.activeNodeExecutions.size > 0,
  );

  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);

  const {
    isOpen: isContextMenuOpen,
    menuItems: contextMenuItems,
    openNodeMenu,
    openEdgeMenu,
    openPaneMenu,
    openSelectionMenu,
    close: closeContextMenu,
  } = useContextMenu();

  // A touch long-press opens the Radix menu without a React Flow context-menu
  // event, so remember the last pointer-down and fall back to the node or pane
  // menu under it when the menu opens with nothing recorded.
  const lastPointerRef = useRef<{
    target: EventTarget | null;
    x: number;
    y: number;
  } | null>(null);

  const handleTriggerPointerDown = useCallback((event: React.PointerEvent) => {
    lastPointerRef.current = {
      target: event.target,
      x: event.clientX,
      y: event.clientY,
    };
  }, []);

  const handleContextMenuOpenChange = useCallback(
    (isOpen: boolean) => {
      if (!isOpen) {
        closeContextMenu();
        return;
      }
      // Read the store, not the render value: a right-click records its target
      // in the same event, just before Radix reports the open.
      const pointer = lastPointerRef.current;
      if (useContextMenuStore.getState().isOpen || !pointer) {
        return;
      }
      const nodeId =
        pointer.target instanceof Element
          ? pointer.target.closest('.react-flow__node')?.getAttribute('data-id')
          : null;
      if (nodeId) {
        openNodeMenu(nodeId, pointer.x, pointer.y);
      } else {
        openPaneMenu(pointer.x, pointer.y);
      }
    },
    [closeContextMenu, openNodeMenu, openPaneMenu],
  );

  useSelectionHighlight({
    getConnectedNodeIds,
    selectedNodeIds,
    setHighlightedNodeIds,
  });

  const { nodeMap, styledEdges } = useStyledWorkflowEdges({
    activeNodeExecutions,
    currentNodeId,
    edges,
    executingNodeIds,
    hasActiveNodeExecutions,
    highlightedNodeIds,
    isRunning,
    nodes,
  });

  const { handleMoveEnd, handleMoveStart, isMinimapVisible } =
    useMinimapVisibility(showMinimap);

  const {
    checkValidConnection,
    handleConnectEnd,
    handleDragOver,
    handleDrop,
    handleEdgeClick,
    handleEdgeContextMenu,
    handleNodeClick,
    handleNodeContextMenu,
    handleNodeDrag,
    handleNodeDragStart,
    handleNodeDragStop,
    handlePaneClick,
    handlePaneContextMenu,
    handleSelectionChange,
    handleSelectionContextMenu,
  } = useWorkflowCanvasHandlers({
    addNode,
    createGroup,
    deleteGroup,
    edges,
    findCompatibleHandle,
    groups,
    isValidConnection,
    nodeMap,
    nodes,
    onConnect,
    onEdgesChange,
    onNodesChange,
    openConnectionDropMenu,
    openEdgeMenu,
    openModal,
    openNodeMenu,
    openPaneMenu,
    openSelectionMenu,
    reactFlow,
    selectEdge,
    selectedNodeIds,
    selectNode,
    setDraggingNodeId,
    setSelectedNodeIds,
    toggleNodeLock,
    unlockAllNodes,
  });

  const fitViewOptions = useMemo(
    () => getFitViewOptions(hasCanvasTools, hasBottomBar),
    [hasBottomBar, hasCanvasTools],
  );
  const { markTouched, markTouchedOnUserMove, refitAfterResize } =
    useFitUntilTouched(fitViewOptions);

  const handleNodesChange = useCallback(
    (changes: NodeChangeset<WorkflowNode>) => {
      const nodeChanges = changes.toArray();
      onNodesChange(nodeChanges);
      refitAfterResize(nodeChanges);
    },
    [onNodesChange, refitAfterResize],
  );
  const handleCanvasPointerDown = useCallback(
    (event: React.PointerEvent) => {
      markTouched();
      handleTriggerPointerDown(event);
    },
    [handleTriggerPointerDown, markTouched],
  );
  const handleCanvasMoveStart = useCallback(
    (event: MouseEvent | TouchEvent | null) => {
      markTouchedOnUserMove(event);
      handleMoveStart();
    },
    [handleMoveStart, markTouchedOnUserMove],
  );
  const handleEdgesChange = useCallback(
    (changes: EdgeChangeset<WorkflowEdge>) => onEdgesChange(changes.toArray()),
    [onEdgesChange],
  );

  return (
    <ContextMenu onOpenChange={handleContextMenuOpenChange}>
      <ContextMenuTrigger asChild>
        <div
          role="application"
          className="size-full relative"
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onPointerDown={handleCanvasPointerDown}
        >
          <ReactFlow<WorkflowNode, WorkflowEdge>
            nodes={nodes}
            edges={styledEdges}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={onConnect}
            onConnectEnd={handleConnectEnd}
            onNodeClick={handleNodeClick}
            onPaneClick={handlePaneClick}
            onSelectionChange={handleSelectionChange}
            onNodeContextMenu={handleNodeContextMenu}
            onEdgeContextMenu={handleEdgeContextMenu}
            onPaneContextMenu={handlePaneContextMenu}
            onSelectionContextMenu={handleSelectionContextMenu}
            onNodeDragStart={handleNodeDragStart}
            onNodeDrag={handleNodeDrag}
            onNodeDragStop={handleNodeDragStop}
            onEdgeClick={handleEdgeClick}
            isValidConnection={checkValidConnection}
            nodeTypes={nodeTypesProp ?? defaultNodeTypes}
            edgeTypes={edgeTypesMap}
            fitView
            fitViewOptions={fitViewOptions}
            snapToGrid
            snapGrid={[16, 16]}
            minZoom={0.1}
            maxZoom={4}
            nodeDragThreshold={5}
            connectionMode={ConnectionMode.Loose}
            selectionMode={SelectionMode.Partial}
            selectionOnDrag
            panOnDrag={[1, 2]}
            onMoveStart={handleCanvasMoveStart}
            onMoveEnd={handleMoveEnd}
            deleteKeyCode={['Backspace', 'Delete']}
            defaultEdgeOptions={{
              animated: false,
              type: edgeStyle,
            }}
            edgesFocusable
            edgesReconnectable
            proOptions={{ hideAttribution: true }}
            onlyRenderVisibleElements={nodes.length > 50}
          >
            <GroupOverlay />
            <Background
              variant={BackgroundVariant.Lines}
              gap={24}
              lineWidth={1}
              color="hsl(var(--foreground) / 0.1)"
            />
            <CanvasControls />
            {showMinimap && (
              <MiniMap
                nodeStrokeWidth={0}
                nodeColor={() => DEFAULT_NODE_COLOR}
                zoomable
                pannable
                maskColor="hsl(var(--background) / 0.8)"
                className={`!border-border !bg-transparent transition-opacity duration-300 ${
                  isMinimapVisible
                    ? 'opacity-100'
                    : 'opacity-0 pointer-events-none'
                }`}
              />
            )}
            <HelperLines draggingNodeId={draggingNodeId} />
          </ReactFlow>
          <MultiSelectToolbar onDownloadAsZip={onDownloadAsZip} />
          <NodeDetailModal />
          <ShortcutHelpModal />
          <NodeSearch />
          <ConnectionDropMenu />
          <GlobalImageHistory />
        </div>
      </ContextMenuTrigger>
      {isContextMenuOpen ? (
        <ContextMenuContent>
          <ContextMenuItems items={contextMenuItems} />
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  );
}
