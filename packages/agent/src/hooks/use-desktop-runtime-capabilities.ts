'use client';

import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import type { AgentExternalRuntimeKey } from '@genfeedai/contracts/constants';
import type { IDesktopCliAgentRuntimeCapabilities } from '@genfeedai/contracts/desktop';
import { useCallback, useEffect, useState } from 'react';

const capabilityCache = new Map<
  AgentExternalRuntimeKey,
  IDesktopCliAgentRuntimeCapabilities
>();

export function resetDesktopRuntimeCapabilitiesCache(): void {
  capabilityCache.clear();
}

export interface DesktopRuntimeCapabilitiesState {
  capabilities: IDesktopCliAgentRuntimeCapabilities | null;
  isLoading: boolean;
  refresh: () => void;
}

/**
 * Fetches live ACP capabilities (available models, thinking levels, modes)
 * for the selected local Desktop runtime via the Electron bridge.
 */
export function useDesktopRuntimeCapabilities(
  runtimeKey: AgentExternalRuntimeKey | null,
): DesktopRuntimeCapabilitiesState {
  const [capabilities, setCapabilities] =
    useState<IDesktopCliAgentRuntimeCapabilities | null>(() =>
      runtimeKey ? (capabilityCache.get(runtimeKey) ?? null) : null,
    );
  const [isLoading, setIsLoading] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const refresh = useCallback(() => {
    if (runtimeKey) {
      capabilityCache.delete(runtimeKey);
    }
    setRefreshTick((tick) => tick + 1);
  }, [runtimeKey]);

  // use-effect-audit: ignore abortable desktop ACP capabilities probe
  useEffect(() => {
    if (!runtimeKey) {
      setCapabilities(null);
      setIsLoading(false);
      return;
    }

    const cached = capabilityCache.get(runtimeKey);
    if (cached && refreshTick === 0) {
      setCapabilities(cached);
      setIsLoading(false);
      return;
    }

    const bridge = getGenfeedDesktopBridge();
    if (!bridge?.agentRuntime?.listCapabilities) {
      setCapabilities(null);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    void bridge.agentRuntime
      .listCapabilities(runtimeKey, refreshTick > 0)
      .then((list) => {
        if (cancelled) {
          return;
        }
        const match =
          list.find((entry) => entry.runtimeKey === runtimeKey) ?? null;
        if (match) {
          capabilityCache.set(runtimeKey, match);
        }
        setCapabilities(match);
        setIsLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [runtimeKey, refreshTick]);

  return { capabilities, isLoading, refresh };
}
