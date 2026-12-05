import type { ChildProcess } from 'node:child_process';
import type { AgentExternalRuntimeKey } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  IDesktopCliAgentConfigOption,
  IDesktopCliAgentModelOption,
  IDesktopCliAgentRuntimeCapabilities,
} from '@genfeedai/contracts/desktop';
import type { DesktopCliAgentRuntimeDefinition } from '../cli-agent-runtime.constants';
import type {
  AcpAgentCapabilities,
  AcpHttpMcpServerConfig,
  AcpSessionNewResult,
} from './acp-protocol.types';
import { AcpStdioClient } from './acp-stdio-client';
import type { LocalAgentSpawnProcess } from './local-agent-provider.adapter';

const DEFAULT_IDLE_SESSION_TTL_MS = 10 * 60_000;
const DEFAULT_CAPABILITY_CACHE_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_WARM_SESSIONS = 4;
const PROBE_TIMEOUT_MS = 15_000;

export interface AcpPooledSession {
  agentCapabilities?: AcpAgentCapabilities;
  child: ChildProcess;
  client: AcpStdioClient;
  idleTimer: NodeJS.Timeout | null;
  inUse: boolean;
  key: string;
  lastUsedAt: number;
  modelId?: string;
  runtimeKey: AgentExternalRuntimeKey;
  sessionId: string;
  wasResumed: boolean;
}

interface CachedCapabilities {
  capabilities: IDesktopCliAgentRuntimeCapabilities;
  expiresAt: number;
}

export interface AcpSessionManagerOptions {
  capabilityCacheTtlMs?: number;
  idleSessionTtlMs?: number;
  maxWarmSessions?: number;
  now?: () => number;
}

export function extractCapabilitiesFromSessionResult(
  runtimeKey: AgentExternalRuntimeKey,
  result: AcpSessionNewResult,
): IDesktopCliAgentRuntimeCapabilities {
  const models: IDesktopCliAgentModelOption[] = (
    result.models?.availableModels ?? []
  )
    .filter(
      (model) => typeof model.modelId === 'string' && model.modelId.trim(),
    )
    .map((model) => ({
      ...(model.description ? { description: model.description } : {}),
      id: model.modelId.trim(),
      label: model.name?.trim() || model.modelId.trim(),
    }));

  const configOptions: IDesktopCliAgentConfigOption[] = [];

  for (const option of result.configOptions ?? []) {
    if (!option.id || option.id === 'model') {
      continue;
    }
    const choices = (option.options ?? [])
      .filter(
        (choice) => typeof choice.value === 'string' && choice.value.trim(),
      )
      .map((choice) => ({
        label: choice.name?.trim() || choice.value.trim(),
        value: choice.value.trim(),
      }));
    if (choices.length > 0) {
      configOptions.push({
        ...(option.currentValue ? { currentValue: option.currentValue } : {}),
        id: option.id,
        label: option.name?.trim() || option.id,
        options: choices,
      });
    }
  }

  // Synthesize a `mode` config option if the agent reported `modes` separately
  if (
    !configOptions.some((option) => option.id === 'mode') &&
    result.modes?.availableModes?.length
  ) {
    const modeChoices = result.modes.availableModes
      .filter((mode) => typeof mode.id === 'string' && mode.id.trim())
      .map((mode) => ({
        label: mode.name?.trim() || mode.id.trim(),
        value: mode.id.trim(),
      }));
    if (modeChoices.length > 0) {
      configOptions.push({
        ...(result.modes.currentModeId
          ? { currentValue: result.modes.currentModeId }
          : {}),
        id: 'mode',
        label: 'Mode',
        options: modeChoices,
      });
    }
  }

  return {
    configOptions,
    ...(result.models?.currentModelId
      ? { defaultModelId: result.models.currentModelId }
      : {}),
    models,
    runtimeKey,
    transport: 'acp',
  };
}

/**
 * Warm per-thread ACP session pool with LRU/idle eviction, crash recovery,
 * and live model / config-option capability caching.
 */
export class AcpSessionManager {
  private readonly sessions = new Map<string, AcpPooledSession>();
  private readonly killMap = new Map<string, (child: ChildProcess) => void>();
  private readonly capabilityCache = new Map<
    AgentExternalRuntimeKey,
    CachedCapabilities
  >();
  private readonly capabilityCacheTtlMs: number;
  private readonly idleSessionTtlMs: number;
  private readonly maxWarmSessions: number;
  private readonly now: () => number;

  constructor(options: AcpSessionManagerOptions = {}) {
    this.capabilityCacheTtlMs =
      options.capabilityCacheTtlMs ?? DEFAULT_CAPABILITY_CACHE_TTL_MS;
    this.idleSessionTtlMs =
      options.idleSessionTtlMs ?? DEFAULT_IDLE_SESSION_TTL_MS;
    this.maxWarmSessions = options.maxWarmSessions ?? DEFAULT_MAX_WARM_SESSIONS;
    this.now = options.now ?? Date.now;
  }

  getCachedCapabilities(
    runtimeKey: AgentExternalRuntimeKey,
  ): IDesktopCliAgentRuntimeCapabilities | null {
    const entry = this.capabilityCache.get(runtimeKey);
    if (!entry) {
      return null;
    }
    if (this.now() >= entry.expiresAt) {
      this.capabilityCache.delete(runtimeKey);
      return null;
    }
    return entry.capabilities;
  }

  getWarmSessionCount(): number {
    return this.sessions.size;
  }

  async acquireSession(params: {
    environment: NodeJS.ProcessEnv;
    killProcessTree: (child: ChildProcess) => void;
    mcpServers: AcpHttpMcpServerConfig[];
    resumeSessionId: string | null;
    runtime: DesktopCliAgentRuntimeDefinition;
    runtimeKey: AgentExternalRuntimeKey;
    spawnProcess: LocalAgentSpawnProcess;
    systemPrompt: string;
    threadId: string;
    workspaceDir: string;
  }): Promise<{ isReused: boolean; session: AcpPooledSession }> {
    const key = `${params.threadId}::${params.runtimeKey}::${params.workspaceDir}`;
    const existing = this.sessions.get(key);

    if (existing && !existing.inUse && existing.client.isAlive()) {
      if (existing.idleTimer) {
        clearTimeout(existing.idleTimer);
        existing.idleTimer = null;
      }
      existing.inUse = true;
      existing.lastUsedAt = this.now();
      existing.client.clearStderrTail();
      return { isReused: true, session: existing };
    }

    if (existing && !existing.inUse) {
      this.evictSession(key);
    }

    this.evictIfOverCapacity();

    const child = params.spawnProcess(
      params.runtime.acpCommand,
      [...params.runtime.acpArgs],
      {
        cwd: params.workspaceDir,
        detached: process.platform !== 'win32',
        env: params.environment,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );

    const client = new AcpStdioClient({ child });
    try {
      const initResult = await client.initialize();
      const agentCapabilities = initResult.agentCapabilities;
      const supportsAntigravitySystemPromptAppend =
        agentCapabilities?._meta?.antigravity?.systemPrompt?.append === true;
      const sessionMeta = supportsAntigravitySystemPromptAppend
        ? {
            antigravity: {
              systemPrompt: { append: params.systemPrompt },
            },
          }
        : undefined;

      let sessionResult: AcpSessionNewResult | null = null;
      let wasResumed = false;

      if (params.resumeSessionId) {
        const resumeParams = {
          ...(sessionMeta ? { _meta: sessionMeta } : {}),
          cwd: params.workspaceDir,
          mcpServers: params.mcpServers,
          sessionId: params.resumeSessionId,
        };

        if (agentCapabilities?.sessionCapabilities?.resume) {
          try {
            sessionResult = await client.resumeSession(resumeParams);
            wasResumed = true;
          } catch {
            sessionResult = null;
          }
        }

        if (
          !sessionResult &&
          (agentCapabilities?.loadSession ||
            agentCapabilities?.sessionCapabilities?.load)
        ) {
          try {
            sessionResult = await client.loadSession(resumeParams);
            wasResumed = true;
          } catch {
            sessionResult = null;
          }
        }
      }

      if (!sessionResult) {
        sessionResult = await client.createSession({
          ...(sessionMeta ? { _meta: sessionMeta } : {}),
          cwd: params.workspaceDir,
          mcpServers: params.mcpServers,
        });
      }

      const capabilities = extractCapabilitiesFromSessionResult(
        params.runtimeKey,
        sessionResult,
      );
      if (
        capabilities.models.length > 0 ||
        capabilities.configOptions.length > 0
      ) {
        this.capabilityCache.set(params.runtimeKey, {
          capabilities,
          expiresAt: this.now() + this.capabilityCacheTtlMs,
        });
      }

      const pooled: AcpPooledSession = {
        agentCapabilities,
        child,
        client,
        idleTimer: null,
        inUse: true,
        key,
        lastUsedAt: this.now(),
        modelId: sessionResult.models?.currentModelId,
        runtimeKey: params.runtimeKey,
        sessionId: sessionResult.sessionId,
        wasResumed,
      };

      this.sessions.set(key, pooled);
      this.killMap.set(key, params.killProcessTree);
      return { isReused: false, session: pooled };
    } catch (error) {
      client.dispose();
      params.killProcessTree(child);
      throw error;
    }
  }

  releaseSession(session: AcpPooledSession, keepWarm: boolean): void {
    const current = this.sessions.get(session.key);
    if (current !== session) {
      return;
    }

    session.client.setTurnHandlers({});
    session.inUse = false;
    session.lastUsedAt = this.now();

    if (!keepWarm || !session.client.isAlive()) {
      this.evictSession(session.key);
      return;
    }

    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
    }
    session.idleTimer = setTimeout(() => {
      if (!session.inUse) {
        this.evictSession(session.key);
      }
    }, this.idleSessionTtlMs);
    session.idleTimer.unref();
  }

  evictSession(key: string): void {
    const entry = this.sessions.get(key);
    if (!entry) {
      return;
    }

    this.sessions.delete(key);
    const killFn = this.killMap.get(key);
    this.killMap.delete(key);

    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    entry.client.dispose();
    killFn?.(entry.child);
  }

  async probeCapabilities(params: {
    environment: NodeJS.ProcessEnv;
    forceRefresh?: boolean;
    killProcessTree: (child: ChildProcess) => void;
    runtime: DesktopCliAgentRuntimeDefinition;
    runtimeKey: AgentExternalRuntimeKey;
    spawnProcess: LocalAgentSpawnProcess;
    workspaceDir: string;
  }): Promise<IDesktopCliAgentRuntimeCapabilities> {
    if (!params.forceRefresh) {
      const cached = this.getCachedCapabilities(params.runtimeKey);
      if (cached) {
        return cached;
      }
    }

    const child = params.spawnProcess(
      params.runtime.acpCommand,
      [...params.runtime.acpArgs],
      {
        cwd: params.workspaceDir,
        detached: process.platform !== 'win32',
        env: params.environment,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );

    const client = new AcpStdioClient({ child });
    try {
      await client.initialize(PROBE_TIMEOUT_MS);
      const sessionResult = await client.createSession(
        { cwd: params.workspaceDir, mcpServers: [] },
        PROBE_TIMEOUT_MS,
      );
      const capabilities = extractCapabilitiesFromSessionResult(
        params.runtimeKey,
        sessionResult,
      );
      this.capabilityCache.set(params.runtimeKey, {
        capabilities,
        expiresAt: this.now() + this.capabilityCacheTtlMs,
      });
      return capabilities;
    } finally {
      client.dispose();
      params.killProcessTree(child);
    }
  }

  disposeAll(): void {
    for (const key of [...this.sessions.keys()]) {
      const session = this.sessions.get(key);
      if (session?.inUse) {
        session.client.cancelSession(session.sessionId);
      }
      this.evictSession(key);
    }
  }

  private evictIfOverCapacity(): void {
    if (this.sessions.size < this.maxWarmSessions) {
      return;
    }

    const idleSessions = [...this.sessions.values()]
      .filter((session) => !session.inUse)
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt);

    while (
      this.sessions.size >= this.maxWarmSessions &&
      idleSessions.length > 0
    ) {
      const oldest = idleSessions.shift();
      if (oldest) {
        this.evictSession(oldest.key);
      }
    }
  }
}
