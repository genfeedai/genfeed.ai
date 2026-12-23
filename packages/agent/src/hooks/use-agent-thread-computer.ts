import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import type { IAgentThreadComputer } from '@genfeedai/contracts/interfaces';
import { useMemo, useSyncExternalStore } from 'react';

/** How often the open thread checks that its computer can still be reached. */
const REFRESH_MS = 5_000;

type ComputerReader = Pick<AgentApiService, 'getThreadComputer'>;

/** Asks the API again and again while something is subscribed. */
function createComputerStore(
  apiService: ComputerReader,
  threadId: string | null,
) {
  let known: IAgentThreadComputer | null = null;
  return {
    read: () => known,
    subscribe: (notify: () => void) => {
      if (!threadId) return () => undefined;
      const controller = new AbortController();
      const refresh = async () => {
        if (document.visibilityState === 'hidden') return;
        const computer = await apiService
          .getThreadComputer(threadId, controller.signal)
          .catch(() => null);
        if (controller.signal.aborted) return;
        known = computer;
        notify();
      };
      void refresh();
      const timer = setInterval(() => void refresh(), REFRESH_MS);
      return () => {
        controller.abort();
        clearInterval(timer);
      };
    },
  };
}

/**
 * The computer the open thread runs on, for its owner. Null while unknown, for
 * a thread of somebody else, and without a `threadId`.
 */
export function useAgentThreadComputer(
  apiService: ComputerReader,
  threadId: string | null,
): IAgentThreadComputer | null {
  const { read, subscribe } = useMemo(
    () => createComputerStore(apiService, threadId),
    [apiService, threadId],
  );
  return useSyncExternalStore(subscribe, read, read);
}

/** The computer takes messages from here right now. */
export function canSendToComputer(
  thread: IAgentThreadComputer | null | undefined,
): boolean {
  return Boolean(
    thread?.isRemoteRuntime &&
      thread.computer?.isRemoteControlOn &&
      thread.computer.isOnline,
  );
}
