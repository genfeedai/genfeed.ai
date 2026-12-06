'use client';

import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import type { IDesktopEditingTool } from '@genfeedai/contracts/desktop';
import { useState, useSyncExternalStore } from 'react';

export interface DesktopEditingToolsState {
  /** Tools that are missing or too old. */
  attention: IDesktopEditingTool[];
  hasFailed: boolean;
  /** False outside Desktop and in a Desktop build that cannot check tools. */
  isSupported: boolean;
  isLoading: boolean;
  refresh: () => void;
  tools: IDesktopEditingTool[];
}

interface ToolsSnapshot {
  hasFailed: boolean;
  isLoading: boolean;
  tools: IDesktopEditingTool[];
}

const EMPTY_TOOLS: IDesktopEditingTool[] = [];

/**
 * One look at this computer's tools per mounted hook. The first subscriber
 * starts it, and a refresh looks again without reusing Desktop's earlier
 * answer, so no effect is needed to run it.
 */
function createToolsStore() {
  let snapshot: ToolsSnapshot = {
    hasFailed: false,
    isLoading: true,
    tools: EMPTY_TOOLS,
  };
  let hasStarted = false;
  const listeners = new Set<() => void>();
  const publish = (next: ToolsSnapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const look = async (forceRefresh: boolean): Promise<void> => {
    const bridge = getGenfeedDesktopBridge();
    if (!bridge || typeof bridge.app.detectEditingTools !== 'function') {
      publish({ hasFailed: false, isLoading: false, tools: EMPTY_TOOLS });
      return;
    }

    publish({ ...snapshot, isLoading: true });
    try {
      const readiness = await bridge.app.detectEditingTools(forceRefresh);
      publish({ hasFailed: false, isLoading: false, tools: readiness.tools });
    } catch {
      publish({ hasFailed: true, isLoading: false, tools: EMPTY_TOOLS });
    }
  };

  return {
    getSnapshot: () => snapshot,
    refresh: () => void look(true),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      if (!hasStarted) {
        hasStarted = true;
        void look(false);
      }
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * The programs local edits need (ffmpeg, the Genfeed CLI, ...) and which ones
 * this computer lacks. Empty outside Genfeed Desktop.
 */
export function useDesktopEditingTools(): DesktopEditingToolsState {
  const [store] = useState(createToolsStore);
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const bridge = getGenfeedDesktopBridge();

  return {
    ...state,
    attention: state.tools.filter((tool) => tool.status !== 'found'),
    isSupported:
      bridge !== null && typeof bridge.app.detectEditingTools === 'function',
    refresh: store.refresh,
  };
}
