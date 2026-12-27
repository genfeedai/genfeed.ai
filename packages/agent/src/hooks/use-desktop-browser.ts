'use client';

import { useDesktopBrowserPanelStore } from '@genfeedai/agent/stores/desktop-browser-panel.store';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import type {
  IDesktopBrowserBridge,
  IDesktopBrowserState,
} from '@genfeedai/contracts/desktop';
import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
let snapshot: IDesktopBrowserState | null = null;
let stopFollowing: (() => void) | null = null;

/** The browser of Genfeed Desktop; null on the web and in older builds. */
export function getDesktopBrowser(): IDesktopBrowserBridge | null {
  return getGenfeedDesktopBridge()?.browser ?? null;
}

function publish(next: IDesktopBrowserState): void {
  const { agentThreadId } = next;
  const isNewAgent = agentThreadId !== (snapshot?.agentThreadId ?? null);
  snapshot = next;
  if (agentThreadId && isNewAgent)
    useDesktopBrowserPanelStore.getState().showForAgent(agentThreadId);
  for (const listener of listeners) listener();
}

/** Follows the browser in Electron main while anything on the page reads it. */
function follow(browser: IDesktopBrowserBridge): () => void {
  let isFollowing = true;
  const unsubscribe = browser.onStateChanged(publish);
  void browser
    .getState()
    .then((first) => {
      if (isFollowing && !snapshot) publish(first);
    })
    .catch(() => undefined);
  return () => {
    isFollowing = false;
    unsubscribe();
    snapshot = null;
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const browser = getDesktopBrowser();
  if (browser && !stopFollowing) stopFollowing = follow(browser);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopFollowing?.();
    stopFollowing = null;
  };
}

/** What the Desktop browser shows right now, or null before it is known. */
export function useDesktopBrowserState(): IDesktopBrowserState | null {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => null,
  );
}
