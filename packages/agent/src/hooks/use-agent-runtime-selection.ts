'use client';

import {
  type AgentThreadUpdateFailure,
  useAgentThreadUpdate,
} from '@genfeedai/agent/hooks/use-agent-thread-update';
import { useDesktopLocalTools } from '@genfeedai/agent/hooks/use-desktop-local-tools';
import { useDesktopRuntimeCapabilities } from '@genfeedai/agent/hooks/use-desktop-runtime-capabilities';
import type {
  AgentRuntimeCatalog,
  AgentRuntimeOption,
} from '@genfeedai/agent/models/agent-runtime.model';
import type {
  AgentApiService,
  AgentInstallReadiness,
} from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  buildAgentRuntimeCatalog,
  getDesktopCliRuntimeOption,
  HOSTED_GENFEED_RUNTIME_OPTION,
  isDesktopCliRuntimeAvailable,
  isDesktopCliRuntimeKey,
  resolveDesktopCliRuntimeBlocker,
  resolveThreadRuntimeOption,
  resolveWebCliRuntimeKey,
} from '@genfeedai/agent/utils/agent-runtime-options.util';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import {
  AGENT_EXTERNAL_RUNTIME_KEYS,
  type AgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants';
import type {
  IDesktopCliAgentRuntimeCapabilities,
  IDesktopLocalToolReadiness,
} from '@genfeedai/contracts/desktop';
import { useCallback, useEffect, useMemo, useState } from 'react';

const DESKTOP_PREFERRED_RUNTIME_STORAGE_KEY =
  'genfeed:desktop:preferred-runtime';

const DESKTOP_LOCAL_RUNTIME_PRIORITY: readonly AgentExternalRuntimeKey[] = [
  AGENT_EXTERNAL_RUNTIME_KEYS.ANTIGRAVITY_CLI,
  AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
  AGENT_EXTERNAL_RUNTIME_KEYS.CODEX_CLI,
  AGENT_EXTERNAL_RUNTIME_KEYS.OPENCODE_CLI,
];

function readDesktopPreferredRuntimeKey(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage.getItem(DESKTOP_PREFERRED_RUNTIME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeDesktopPreferredRuntimeKey(runtimeKey: string): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(
      DESKTOP_PREFERRED_RUNTIME_STORAGE_KEY,
      runtimeKey,
    );
  } catch {
    // Ignore restricted storage.
  }
}

/**
 * Picks the best available local ACP/CLI runtime for a new Desktop thread
 * (respecting a saved user preference, including explicit Cloud opt-in).
 */
export function resolveDefaultDesktopRuntimeKey(
  desktopTools: IDesktopLocalToolReadiness | null | undefined,
  isDetectionResolved = true,
): string | null {
  const saved = readDesktopPreferredRuntimeKey();
  if (saved !== null) {
    if (!saved) {
      return null;
    }
    if (!isDesktopCliRuntimeKey(saved)) {
      return saved;
    }
    if (
      !isDetectionResolved ||
      isDesktopCliRuntimeAvailable(saved, desktopTools)
    ) {
      return saved;
    }
  }

  for (const key of DESKTOP_LOCAL_RUNTIME_PRIORITY) {
    if (isDesktopCliRuntimeAvailable(key, desktopTools)) {
      return key;
    }
  }

  return null;
}

export interface AgentRuntimeSelection {
  capabilities: IDesktopCliAgentRuntimeCapabilities | null;
  catalog: AgentRuntimeCatalog;
  updateFailure: AgentThreadUpdateFailure | null;
  /** True when a local ACP/CLI runtime can run on this desktop. */
  hasDesktopCliRuntimes: boolean;
  onRuntimeChange: (runtime: AgentRuntimeOption) => void;
  /**
   * What the composer must say about local CLIs: why the selected local
   * runtime cannot run, else, before a new thread starts, which installed CLI
   * needs an update. An open thread that does not need that CLI says nothing.
   */
  runtimeNotice: string | null;
  selectedRuntime: AgentRuntimeOption;
  /**
   * Moves the thread (or the draft) to the credit-billed Genfeed runtime,
   * through the same persistence as any runtime change.
   */
  switchToHosted: () => void;
  /**
   * The local CLI runtime the thread (or draft) is bound to when this is not
   * Desktop, where it cannot run and sends are blocked, else null.
   */
  webBlockedRuntime: AgentRuntimeOption | null;
}

/**
 * Runtime routing for the active thread (or the next new thread): builds the
 * catalog, resolves the selection, and persists changes on the thread.
 */
export function useAgentRuntimeSelection(params: {
  apiService: AgentApiService;
  isActive?: boolean;
}): AgentRuntimeSelection {
  const { apiService, isActive = true } = params;
  const { failure: updateFailure, runUpdate } = useAgentThreadUpdate();
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const threads = useAgentChatStore((s) => s.threads);
  const updateThread = useAgentChatStore((s) => s.updateThread);
  const draftRuntimeKey = useAgentChatStore((s) => s.draftRuntimeKey);
  const setDraftRuntimeKey = useAgentChatStore((s) => s.setDraftRuntimeKey);
  const draftRequestedModel = useAgentChatStore((s) => s.draftRequestedModel);
  const setDraftRequestedModel = useAgentChatStore(
    (s) => s.setDraftRequestedModel,
  );
  const { isResolved: isDetectionResolved, tools: desktopTools } =
    useDesktopLocalTools();
  const [installReadiness, setInstallReadiness] =
    useState<AgentInstallReadiness | null>(null);

  // use-effect-audit: ignore abortable install readiness fetch
  useEffect(() => {
    if (!isActive) {
      return;
    }

    const controller = new AbortController();

    apiService
      .getInstallReadiness(controller.signal)
      .then((readiness) => {
        if (!controller.signal.aborted) {
          setInstallReadiness(readiness);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setInstallReadiness(null);
        }
      });

    return () => controller.abort();
  }, [apiService, isActive]);

  const catalog = useMemo(
    () =>
      buildAgentRuntimeCatalog({
        desktopTools,
        readiness: installReadiness,
      }),
    [desktopTools, installReadiness],
  );

  const activeThread = useMemo(
    () => threads.find((thread) => thread.id === activeThreadId) ?? null,
    [activeThreadId, threads],
  );

  const hasDesktopBridge = getGenfeedDesktopBridge() !== null;
  const effectiveDraftRuntimeKey =
    draftRuntimeKey ??
    (hasDesktopBridge && !activeThreadId
      ? resolveDefaultDesktopRuntimeKey(desktopTools, isDetectionResolved)
      : null);

  const draftRuntime = useMemo(() => {
    const base = effectiveDraftRuntimeKey
      ? (catalog.options.find(
          (option) => option.key === effectiveDraftRuntimeKey,
        ) ??
        (isDesktopCliRuntimeKey(effectiveDraftRuntimeKey)
          ? getDesktopCliRuntimeOption(effectiveDraftRuntimeKey)
          : null))
      : null;
    if (!base) {
      return null;
    }
    return draftRequestedModel
      ? { ...base, requestedModel: draftRequestedModel }
      : base;
  }, [catalog, draftRequestedModel, effectiveDraftRuntimeKey]);

  const selectedRuntime = useMemo(() => {
    if (!activeThreadId && draftRuntime) {
      return draftRuntime;
    }

    return resolveThreadRuntimeOption({ catalog, thread: activeThread });
  }, [activeThread, activeThreadId, catalog, draftRuntime]);

  const draftKeyToPersist =
    draftRuntime?.key ??
    (draftRequestedModel ? activeThread?.runtimeKey : undefined);
  const draftModelToPersist =
    draftRuntime?.requestedModel ?? (draftRequestedModel || undefined);
  const confirmedRuntimeKey = activeThread?.runtimeKey;
  const confirmedRequestedModel = activeThread?.requestedModel;

  // A failed application waits for an explicit runtime choice, even if the
  // thread list refreshes while the deleted conversation remains selected.
  // A runtime picked before the thread existed applies once it is created.
  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!activeThreadId || draftKeyToPersist === undefined || updateFailure) {
      return;
    }

    if (
      confirmedRuntimeKey === draftKeyToPersist &&
      (confirmedRequestedModel || '') === (draftModelToPersist || '')
    ) {
      setDraftRuntimeKey(null);
      setDraftRequestedModel(null);
      return;
    }

    const controller = new AbortController();
    void runUpdate(
      activeThreadId,
      (signal) =>
        apiService.updateThread(
          activeThreadId,
          {
            requestedModel: draftModelToPersist,
            runtimeKey: draftKeyToPersist,
          },
          signal,
        ),
      { signal: controller.signal },
    ).then((updated) => {
      if (updated && !controller.signal.aborted) {
        updateThread(activeThreadId, updated);
        setDraftRuntimeKey(null);
        setDraftRequestedModel(null);
      }
    });

    return () => controller.abort();
  }, [
    activeThreadId,
    apiService,
    draftKeyToPersist,
    draftModelToPersist,
    confirmedRuntimeKey,
    confirmedRequestedModel,
    runUpdate,
    setDraftRequestedModel,
    setDraftRuntimeKey,
    updateFailure,
    updateThread,
  ]);

  const onRuntimeChange = useCallback(
    (runtime: AgentRuntimeOption) => {
      if (hasDesktopBridge) {
        writeDesktopPreferredRuntimeKey(runtime.key);
      }

      if (!activeThreadId) {
        const isSwitchingRuntime =
          runtime.key !== (draftRuntimeKey ?? effectiveDraftRuntimeKey ?? '');
        setDraftRuntimeKey(runtime.key || null);
        setDraftRequestedModel(
          isSwitchingRuntime ? null : runtime.requestedModel || null,
        );
        return;
      }

      setDraftRuntimeKey(null);
      setDraftRequestedModel(null);
      void runUpdate(activeThreadId, (signal) =>
        apiService.updateThread(
          activeThreadId,
          {
            requestedModel: runtime.requestedModel,
            runtimeKey: runtime.key,
          },
          signal,
        ),
      ).then((updated) => {
        if (updated) updateThread(activeThreadId, updated);
      });
    },
    [
      activeThreadId,
      apiService,
      draftRuntimeKey,
      effectiveDraftRuntimeKey,
      hasDesktopBridge,
      runUpdate,
      setDraftRequestedModel,
      setDraftRuntimeKey,
      updateThread,
    ],
  );

  const switchToHosted = useCallback(
    () => onRuntimeChange(HOSTED_GENFEED_RUNTIME_OPTION),
    [onRuntimeChange],
  );

  const activeLocalRuntimeKey =
    hasDesktopBridge && isDesktopCliRuntimeKey(selectedRuntime.key)
      ? selectedRuntime.key
      : null;
  const { capabilities } = useDesktopRuntimeCapabilities(activeLocalRuntimeKey);

  const webBlockedRuntimeKey = resolveWebCliRuntimeKey({
    activeThreadId,
    draftRuntimeKey,
    hasDesktopBridge,
    thread: activeThread,
  });

  const selectedRuntimeBlocker =
    desktopTools && isDesktopCliRuntimeKey(selectedRuntime.key)
      ? resolveDesktopCliRuntimeBlocker(selectedRuntime.key, desktopTools)
      : null;

  return {
    capabilities,
    catalog,
    updateFailure,
    hasDesktopCliRuntimes: catalog.options.some((option) =>
      isDesktopCliRuntimeKey(option.key),
    ),
    onRuntimeChange,
    runtimeNotice:
      selectedRuntimeBlocker ??
      (activeThreadId ? null : catalog.localToolNotice),
    selectedRuntime,
    switchToHosted,
    webBlockedRuntime: webBlockedRuntimeKey
      ? getDesktopCliRuntimeOption(webBlockedRuntimeKey)
      : null,
  };
}
