'use client';

import { useSyncExternalStore } from 'react';

/**
 * The Agent page's last layout, remembered in this browser: `split` keeps the
 * right column (Threads or Context) open beside the Orchestrator, `focused`
 * gives the Orchestrator the full width. Coming back to `/agent` from another
 * page opens it the way the operator left it.
 */
export type AgentLayoutPreference = 'focused' | 'split';

export const AGENT_LAYOUT_STORAGE_KEY = 'genfeed:agent-layout';

const listeners = new Set<() => void>();

function readStoredLayout(): AgentLayoutPreference | null {
  try {
    const stored = window.localStorage.getItem(AGENT_LAYOUT_STORAGE_KEY);
    return stored === 'focused' || stored === 'split' ? stored : null;
  } catch {
    return null;
  }
}

// Server render and hydration: nothing stored is known, so the route default
// paints and the stored choice follows right after.
const readNothing = (): null => null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent): void => {
    if (event.key === AGENT_LAYOUT_STORAGE_KEY || event.key === null) {
      listener();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function storeAgentLayoutPreference(
  layout: AgentLayoutPreference,
): void {
  try {
    window.localStorage.setItem(AGENT_LAYOUT_STORAGE_KEY, layout);
  } catch {
    // Storage blocked (private window): the layout still holds for the visit.
    return;
  }
  for (const listener of listeners) {
    listener();
  }
}

/** The remembered layout, or null when none is stored (or before hydration). */
export function useAgentLayoutPreference(): AgentLayoutPreference | null {
  return useSyncExternalStore(subscribe, readStoredLayout, readNothing);
}
