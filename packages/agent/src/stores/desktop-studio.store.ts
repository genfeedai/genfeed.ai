import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import type {
  DesktopRemoteSessionScope,
  IDesktopContentSpecialistDefinition,
  IDesktopLocalDelegationRecord,
  IDesktopLocalThreadForkRecord,
  IDesktopLocalThreadForkRequest,
  IDesktopLocalThreadLineage,
  IDesktopRemotePairingResult,
  IDesktopRemoteSessionRecord,
  IDesktopStudioStatus,
} from '@genfeedai/contracts/desktop';
import { useCallback, useSyncExternalStore } from 'react';

const EMPTY_SPECIALISTS: IDesktopContentSpecialistDefinition[] = [];
const EMPTY_DELEGATIONS: IDesktopLocalDelegationRecord[] = [];
const EMPTY_SESSIONS: IDesktopRemoteSessionRecord[] = [];

interface StudioGlobalSnapshot {
  remoteSessions: IDesktopRemoteSessionRecord[];
  specialists: IDesktopContentSpecialistDefinition[];
  status: IDesktopStudioStatus | null;
}

const INITIAL_GLOBAL_SNAPSHOT: StudioGlobalSnapshot = {
  remoteSessions: EMPTY_SESSIONS,
  specialists: EMPTY_SPECIALISTS,
  status: null,
};

let globalSnapshot: StudioGlobalSnapshot = INITIAL_GLOBAL_SNAPSHOT;
const delegationsByThread = new Map<string, IDesktopLocalDelegationRecord[]>();
const lineageByThread = new Map<string, IDesktopLocalThreadLineage | null>();
const listeners = new Set<() => void>();
const watchedThreadIds = new Map<string, number>();
let bridgeUnsubscribe: (() => void) | null = null;

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function refreshDesktopStudioGlobal(): void {
  const studio = getGenfeedDesktopBridge()?.studio;
  if (!studio) {
    return;
  }

  void Promise.all([
    studio.listSpecialists().catch(() => globalSnapshot.specialists),
    studio.listRemoteSessions().catch(() => globalSnapshot.remoteSessions),
    studio.getStatus().catch(() => globalSnapshot.status),
  ]).then(([specialists, remoteSessions, status]) => {
    globalSnapshot = {
      remoteSessions,
      specialists,
      status,
    };
    emitChange();
  });
}

export function refreshDesktopStudioThread(threadId: string): void {
  const studio = getGenfeedDesktopBridge()?.studio;
  if (!studio || !threadId) {
    return;
  }

  void Promise.all([
    studio
      .listDelegations(threadId)
      .catch(() => delegationsByThread.get(threadId) ?? EMPTY_DELEGATIONS),
    studio
      .getThreadLineage(threadId)
      .catch(() => lineageByThread.get(threadId) ?? null),
  ]).then(([delegations, lineage]) => {
    delegationsByThread.set(threadId, delegations);
    lineageByThread.set(threadId, lineage);
    emitChange();
  });
}

function refreshAllWatched(): void {
  refreshDesktopStudioGlobal();
  for (const threadId of watchedThreadIds.keys()) {
    refreshDesktopStudioThread(threadId);
  }
}

function attachBridgeListenerIfNeeded(): void {
  if (listeners.size !== 1 || bridgeUnsubscribe) {
    return;
  }
  const studio = getGenfeedDesktopBridge()?.studio;
  if (!studio) {
    return;
  }
  bridgeUnsubscribe = studio.onDidChange(refreshAllWatched);
}

function detachBridgeListenerIfUnused(): void {
  if (listeners.size === 0 && bridgeUnsubscribe) {
    bridgeUnsubscribe();
    bridgeUnsubscribe = null;
  }
}

function subscribeGlobal(listener: () => void): () => void {
  listeners.add(listener);
  attachBridgeListenerIfNeeded();
  refreshDesktopStudioGlobal();
  return () => {
    listeners.delete(listener);
    detachBridgeListenerIfUnused();
  };
}

function getGlobalSnapshot(): StudioGlobalSnapshot {
  return globalSnapshot;
}

function getServerGlobalSnapshot(): StudioGlobalSnapshot {
  return INITIAL_GLOBAL_SNAPSHOT;
}

export function resetDesktopStudioStoreForTests(): void {
  globalSnapshot = INITIAL_GLOBAL_SNAPSHOT;
  delegationsByThread.clear();
  lineageByThread.clear();
  watchedThreadIds.clear();
  if (bridgeUnsubscribe) {
    bridgeUnsubscribe();
    bridgeUnsubscribe = null;
  }
}

export function useDesktopStudioGlobal(): StudioGlobalSnapshot {
  return useSyncExternalStore(
    subscribeGlobal,
    getGlobalSnapshot,
    getServerGlobalSnapshot,
  );
}

export function useDesktopStudioThread(threadId: string | null): {
  delegations: IDesktopLocalDelegationRecord[];
  lineage: IDesktopLocalThreadLineage | null;
} {
  const subscribe = useCallback(
    (listener: () => void) => {
      listeners.add(listener);
      attachBridgeListenerIfNeeded();

      if (threadId) {
        watchedThreadIds.set(
          threadId,
          (watchedThreadIds.get(threadId) ?? 0) + 1,
        );
        refreshDesktopStudioThread(threadId);
      }

      return () => {
        listeners.delete(listener);
        if (threadId) {
          const nextCount = (watchedThreadIds.get(threadId) ?? 1) - 1;
          if (nextCount <= 0) {
            watchedThreadIds.delete(threadId);
          } else {
            watchedThreadIds.set(threadId, nextCount);
          }
        }
        detachBridgeListenerIfUnused();
      };
    },
    [threadId],
  );

  const delegations = useSyncExternalStore(
    subscribe,
    () =>
      threadId
        ? (delegationsByThread.get(threadId) ?? EMPTY_DELEGATIONS)
        : EMPTY_DELEGATIONS,
    () => EMPTY_DELEGATIONS,
  );

  const lineage = useSyncExternalStore(
    subscribe,
    () => (threadId ? (lineageByThread.get(threadId) ?? null) : null),
    () => null,
  );

  return { delegations, lineage };
}

export async function cancelDesktopStudioDelegation(
  taskId: string,
  parentThreadId?: string | null,
): Promise<IDesktopLocalDelegationRecord | null> {
  const studio = getGenfeedDesktopBridge()?.studio;
  if (!studio) {
    return null;
  }
  const result = await studio.cancelDelegation(taskId);
  if (parentThreadId) {
    refreshDesktopStudioThread(parentThreadId);
  }
  return result;
}

export async function forkDesktopStudioThread(
  request: IDesktopLocalThreadForkRequest,
): Promise<IDesktopLocalThreadForkRecord | null> {
  const studio = getGenfeedDesktopBridge()?.studio;
  if (!studio) {
    return null;
  }
  const record = await studio.forkThread(request);
  refreshDesktopStudioThread(request.parentThreadId);
  refreshDesktopStudioThread(record.childThreadId);
  return record;
}

export async function createDesktopRemotePairing(
  scopes: DesktopRemoteSessionScope[],
): Promise<IDesktopRemotePairingResult | null> {
  const studio = getGenfeedDesktopBridge()?.studio;
  if (!studio) {
    return null;
  }
  const result = await studio.createRemotePairing(scopes);
  refreshDesktopStudioGlobal();
  return result;
}

export async function revokeDesktopRemoteSession(
  sessionId: string,
): Promise<boolean> {
  const studio = getGenfeedDesktopBridge()?.studio;
  if (!studio) {
    return false;
  }
  const revoked = await studio.revokeRemoteSession(sessionId);
  refreshDesktopStudioGlobal();
  return revoked;
}
