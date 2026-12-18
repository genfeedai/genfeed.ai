'use client';

import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import type { AgentExternalRuntimeKey } from '@genfeedai/contracts/constants';
import type { IDesktopCliAgentRuntimeCapabilities } from '@genfeedai/contracts/desktop';
import { useCallback, useSyncExternalStore } from 'react';

interface CapabilitySnapshot {
  capabilities: IDesktopCliAgentRuntimeCapabilities | null;
  isLoading: boolean;
}

const EMPTY_SNAPSHOT: CapabilitySnapshot = {
  capabilities: null,
  isLoading: false,
};

const snapshotsByRuntime = new Map<
  AgentExternalRuntimeKey,
  CapabilitySnapshot
>();
const inFlightByRuntime = new Set<AgentExternalRuntimeKey>();
const listenersByRuntime = new Map<AgentExternalRuntimeKey, Set<() => void>>();

function notifyRuntimeListeners(runtimeKey: AgentExternalRuntimeKey): void {
  const listeners = listenersByRuntime.get(runtimeKey);
  if (!listeners) {
    return;
  }
  for (const listener of listeners) {
    listener();
  }
}

function setRuntimeSnapshot(
  runtimeKey: AgentExternalRuntimeKey,
  next: CapabilitySnapshot,
): void {
  const current = snapshotsByRuntime.get(runtimeKey);
  if (
    current &&
    current.capabilities === next.capabilities &&
    current.isLoading === next.isLoading
  ) {
    return;
  }
  snapshotsByRuntime.set(runtimeKey, next);
  notifyRuntimeListeners(runtimeKey);
}

function loadRuntimeCapabilities(
  runtimeKey: AgentExternalRuntimeKey,
  forceRefresh: boolean,
): void {
  if (!forceRefresh && snapshotsByRuntime.get(runtimeKey)?.capabilities) {
    return;
  }
  if (inFlightByRuntime.has(runtimeKey)) {
    return;
  }

  const bridge = getGenfeedDesktopBridge();
  if (!bridge?.agentRuntime?.listCapabilities) {
    setRuntimeSnapshot(runtimeKey, EMPTY_SNAPSHOT);
    return;
  }

  inFlightByRuntime.add(runtimeKey);
  const existingCapabilities = forceRefresh
    ? null
    : (snapshotsByRuntime.get(runtimeKey)?.capabilities ?? null);
  setRuntimeSnapshot(runtimeKey, {
    capabilities: existingCapabilities,
    isLoading: true,
  });

  void bridge.agentRuntime
    .listCapabilities(runtimeKey, forceRefresh)
    .then((list) => {
      const match =
        list.find((entry) => entry.runtimeKey === runtimeKey) ?? null;
      setRuntimeSnapshot(runtimeKey, {
        capabilities: match,
        isLoading: false,
      });
    })
    .catch(() => {
      setRuntimeSnapshot(runtimeKey, {
        capabilities: snapshotsByRuntime.get(runtimeKey)?.capabilities ?? null,
        isLoading: false,
      });
    })
    .finally(() => {
      inFlightByRuntime.delete(runtimeKey);
    });
}

function subscribeRuntimeCapabilities(
  runtimeKey: AgentExternalRuntimeKey | null,
  listener: () => void,
): () => void {
  if (!runtimeKey) {
    return () => undefined;
  }

  let listeners = listenersByRuntime.get(runtimeKey);
  if (!listeners) {
    listeners = new Set();
    listenersByRuntime.set(runtimeKey, listeners);
  }
  listeners.add(listener);

  if (!snapshotsByRuntime.has(runtimeKey)) {
    loadRuntimeCapabilities(runtimeKey, false);
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      listenersByRuntime.delete(runtimeKey);
    }
  };
}

function getRuntimeCapabilitiesSnapshot(
  runtimeKey: AgentExternalRuntimeKey | null,
): CapabilitySnapshot {
  if (!runtimeKey) {
    return EMPTY_SNAPSHOT;
  }
  return snapshotsByRuntime.get(runtimeKey) ?? EMPTY_SNAPSHOT;
}

function getServerRuntimeCapabilitiesSnapshot(): CapabilitySnapshot {
  return EMPTY_SNAPSHOT;
}

export interface DesktopRuntimeCapabilitiesState {
  capabilities: IDesktopCliAgentRuntimeCapabilities | null;
  isLoading: boolean;
  refresh: () => void;
}

/**
 * Fetches what the local CLI reports (available models, thinking levels, modes)
 * for the selected local Desktop runtime via the Electron bridge.
 */
export function useDesktopRuntimeCapabilities(
  runtimeKey: AgentExternalRuntimeKey | null,
): DesktopRuntimeCapabilitiesState {
  const subscribe = useCallback(
    (listener: () => void) =>
      subscribeRuntimeCapabilities(runtimeKey, listener),
    [runtimeKey],
  );
  const getSnapshot = useCallback(
    () => getRuntimeCapabilitiesSnapshot(runtimeKey),
    [runtimeKey],
  );

  const snapshot = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerRuntimeCapabilitiesSnapshot,
  );

  const refresh = useCallback(() => {
    if (!runtimeKey) {
      return;
    }
    snapshotsByRuntime.delete(runtimeKey);
    loadRuntimeCapabilities(runtimeKey, true);
  }, [runtimeKey]);

  return {
    capabilities: snapshot.capabilities,
    isLoading: snapshot.isLoading,
    refresh,
  };
}
