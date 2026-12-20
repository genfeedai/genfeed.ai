import type { WorkflowNode } from '@genfeedai/contracts/types';
import type { FitViewOptions } from '@xyflow/react';
import { useEffect } from 'react';
import { createIdLookup, filterItemsByIdLookup, hasSomeId } from '../lib';
import { FIT_PADDING } from '../lib/fitPadding';
import { useWorkflowStore } from '../stores/workflow';
import type { NodeGroup } from '../types/groups';
import {
  type CatalogNodeEntry,
  catalogEntryForNodeType,
} from './useAddCatalogNode';

/** Node added by Shift and each letter. */
const ADD_NODE_KEYS: ReadonlyMap<string, string> = new Map([
  ['i', 'imageGen'],
  ['l', 'llm'],
  ['p', 'promptConstructor'],
  ['v', 'videoGen'],
]);

interface UseCanvasKeyboardShortcutsParams {
  selectedNodeIds: string[];
  groups: NodeGroup[];
  nodes: WorkflowNode[];
  toggleNodeLock: (nodeId: string) => void;
  createGroup: (nodeIds: string[]) => string;
  deleteGroup: (groupId: string) => void;
  unlockAllNodes: () => void;
  addCatalogNode: (entry: CatalogNodeEntry) => string | null;
  fitView: (options?: FitViewOptions) => void;
  openShortcutHelp: () => void;
  openNodeSearch: () => void;
  deleteSelectedElements: () => void;
}

/**
 * Hook that handles keyboard shortcuts for the workflow canvas
 *
 * Shortcuts:
 * - L: Toggle lock on selected nodes
 * - F: Fit view to selection (or all if none selected)
 * - ?: Show shortcut help modal
 * - Ctrl/Cmd+F: Open node search
 * - Ctrl/Cmd+G: Create group from selection
 * - Ctrl/Cmd+Shift+G: Ungroup selected nodes
 * - Ctrl/Cmd+Shift+L: Unlock all nodes
 * - Shift+I: Add image generator node
 * - Shift+V: Add video generator node
 * - Shift+P: Add prompt node
 * - Shift+L: Add LLM node
 * - Ctrl/Cmd+Z: Undo
 * - Ctrl/Cmd+Shift+Z: Redo
 */
export function useCanvasKeyboardShortcuts({
  selectedNodeIds,
  groups,
  nodes,
  toggleNodeLock,
  createGroup,
  deleteGroup,
  unlockAllNodes,
  addCatalogNode,
  fitView,
  openShortcutHelp,
  openNodeSearch,
  deleteSelectedElements,
}: UseCanvasKeyboardShortcutsParams) {
  // use-effect-audit: ignore subscribes to window keydown for the canvas shortcuts
  useEffect(() => {
    const selectedNodeIdLookup = createIdLookup(selectedNodeIds);

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing in input
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target as HTMLElement)?.contentEditable === 'true' ||
        (e.target as HTMLElement)?.closest?.(
          '[role="textbox"], [role="combobox"], [role="searchbox"]',
        )
      ) {
        return;
      }

      const isMod = e.ctrlKey || e.metaKey;
      // Shift and Caps Lock report letters in upper case; match on one case
      const key = e.key.toLowerCase();

      // Delete/Backspace - Delete selected elements
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedElements();
        return;
      }

      // F - Fit view to selection (or all nodes if none selected)
      if (key === 'f' && !isMod && !e.shiftKey) {
        e.preventDefault();
        if (selectedNodeIds.length > 0) {
          const selectedNodes = filterItemsByIdLookup(
            nodes,
            selectedNodeIdLookup,
          );
          fitView({
            duration: 200,
            nodes: selectedNodes,
            padding: FIT_PADDING.selection,
          });
        } else {
          // Fit to all nodes
          fitView({ duration: 200, padding: FIT_PADDING.graph });
        }
      }

      // ? - Show shortcut help modal
      if (e.key === '?' && e.shiftKey && !isMod) {
        e.preventDefault();
        openShortcutHelp();
      }

      // Ctrl/Cmd+F - Open node search
      if (key === 'f' && isMod && !e.shiftKey) {
        e.preventDefault();
        openNodeSearch();
      }

      // L - Toggle lock on selected nodes
      if (key === 'l' && !isMod && !e.shiftKey) {
        e.preventDefault();
        for (const nodeId of selectedNodeIds) {
          toggleNodeLock(nodeId);
        }
      }

      // Ctrl+G - Create group from selected nodes
      if (key === 'g' && isMod && !e.shiftKey) {
        e.preventDefault();
        if (selectedNodeIds.length > 1) {
          createGroup(selectedNodeIds);
        }
      }

      // Ctrl+Shift+G - Ungroup (delete group containing selected nodes)
      if (key === 'g' && isMod && e.shiftKey) {
        e.preventDefault();
        const group = groups.find((candidate) =>
          hasSomeId(candidate.nodeIds, selectedNodeIdLookup),
        );
        if (group) {
          deleteGroup(group.id);
        }
      }

      // Ctrl+Shift+L - Unlock all nodes
      if (key === 'l' && isMod && e.shiftKey) {
        e.preventDefault();
        unlockAllNodes();
      }

      // Shift+I/V/P/L - Add a node at the centre of the canvas
      const nodeTypeToAdd = ADD_NODE_KEYS.get(key);
      if (nodeTypeToAdd && e.shiftKey && !isMod) {
        e.preventDefault();
        addCatalogNode(catalogEntryForNodeType(nodeTypeToAdd));
      }

      // Cmd/Ctrl+Z - Undo
      if (key === 'z' && isMod && !e.shiftKey) {
        e.preventDefault();
        useWorkflowStore.temporal.getState().undo();
      }

      // Cmd/Ctrl+Shift+Z - Redo
      if (key === 'z' && isMod && e.shiftKey) {
        e.preventDefault();
        useWorkflowStore.temporal.getState().redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedNodeIds,
    toggleNodeLock,
    createGroup,
    deleteGroup,
    unlockAllNodes,
    groups,
    nodes,
    addCatalogNode,
    fitView,
    openShortcutHelp,
    openNodeSearch,
    deleteSelectedElements,
  ]);
}
