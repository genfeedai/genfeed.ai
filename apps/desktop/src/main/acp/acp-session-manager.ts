import type { ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import type { AgentExternalRuntimeKey } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  IDesktopCliAgentConfigOption,
  IDesktopCliAgentModelOption,
  IDesktopCliAgentRuntimeCapabilities,
} from '@genfeedai/contracts/desktop';
import type { DesktopCliAgentRuntimeDefinition } from '../cli-agent-runtime.constants';
import {
  ACP_PROTOCOL_VERSION,
  type AcpAgentCapabilities,
  type AcpHttpMcpServerConfig,
  type AcpSessionConfigOption,
  type AcpSessionConfigOptionValue,
  type AcpSessionNewResult,
} from './acp-protocol.types';
import { AcpProcessError, AcpStdioClient } from './acp-stdio-client';
import type { LocalAgentSpawnProcess } from './local-agent-provider.adapter';

const DEFAULT_IDLE_SESSION_TTL_MS = 10 * 60_000;
const DEFAULT_CAPABILITY_CACHE_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_WARM_SESSIONS = 4;
const PROBE_TIMEOUT_MS = 15_000;

export interface AcpPooledSession {
  agentCapabilities?: AcpAgentCapabilities;
  child: ChildProcess;
  client: AcpStdioClient;
  /** The model a turn without an override runs on, whatever is selected now. */
  defaultModelId?: string;
  idleTimer: NodeJS.Timeout | null;
  inUse: boolean;
  isEvicted: boolean;
  key: string;
  killProcessTree: (child: ChildProcess) => void;
  lastUsedAt: number;
  mcpSignature: string;
  modeSource: 'config_option' | 'legacy_mode' | null;
  modelConfigId: string | null;
  modelId?: string;
  modelSource: 'config_option' | 'legacy';
  promptSignature: string;
  runtimeKey: AgentExternalRuntimeKey;
  sessionId: string;
  wasResumed: boolean;
}

interface InFlightAcpProcess {
  abort: () => void;
}

function hashText(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashMcpServers(mcpServers: readonly AcpHttpMcpServerConfig[]): string {
  return hashText(JSON.stringify(mcpServers));
}

async function openOrResumeAcpSession(params: {
  agentCapabilities?: AcpAgentCapabilities;
  client: AcpStdioClient;
  mcpServers: AcpHttpMcpServerConfig[];
  resumeSessionId: string | null;
  sessionMeta?: Record<string, unknown>;
  workspaceDir: string;
}): Promise<{ sessionResult: AcpSessionNewResult; wasResumed: boolean }> {
  const {
    agentCapabilities,
    client,
    mcpServers,
    resumeSessionId,
    sessionMeta,
    workspaceDir,
  } = params;
  let sessionResult: AcpSessionNewResult | null = null;
  let wasResumed = false;

  if (resumeSessionId) {
    const resumeParams = {
      ...(sessionMeta ? { _meta: sessionMeta } : {}),
      cwd: workspaceDir,
      mcpServers,
      sessionId: resumeSessionId,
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
      cwd: workspaceDir,
      mcpServers,
    });
  }

  return { sessionResult, wasResumed };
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

interface ExtractedSessionCapabilities {
  capabilities: IDesktopCliAgentRuntimeCapabilities;
  modeSource: 'config_option' | 'legacy_mode' | null;
  modelConfigId: string | null;
  modelSource: 'config_option' | 'legacy';
}

function flattenConfigChoices(
  options: AcpSessionConfigOption['options'],
): AcpSessionConfigOptionValue[] {
  return (options ?? []).flatMap((entry) =>
    'options' in entry ? (entry.options ?? []) : [entry],
  );
}

function extractCapabilitiesFromSessionResult(
  runtimeKey: AgentExternalRuntimeKey,
  result: AcpSessionNewResult,
): ExtractedSessionCapabilities {
  let models: IDesktopCliAgentModelOption[] = (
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
  let defaultModelId = result.models?.currentModelId?.trim() || undefined;
  let modelConfigId: string | null = null;
  let modelSource: 'config_option' | 'legacy' = 'legacy';

  const configOptions: IDesktopCliAgentConfigOption[] = [];
  let hasConfigModeOption = false;

  for (const option of result.configOptions ?? []) {
    if (!option.id) {
      continue;
    }
    const choices = flattenConfigChoices(option.options)
      .filter(
        (choice) => typeof choice.value === 'string' && choice.value.trim(),
      )
      .map((choice) => ({
        ...(choice.description ? { description: choice.description } : {}),
        label: choice.name?.trim() || choice.value.trim(),
        value: choice.value.trim(),
      }));

    if (option.id === 'model' || option.category === 'model') {
      if (models.length === 0 && choices.length > 0) {
        models = choices.map((choice) => ({
          ...(choice.description ? { description: choice.description } : {}),
          id: choice.value,
          label: choice.label,
        }));
        defaultModelId = option.currentValue?.trim() || defaultModelId;
        modelConfigId = option.id;
        modelSource = 'config_option';
      }
      continue;
    }

    if (choices.length > 0) {
      if (option.id === 'mode') {
        hasConfigModeOption = true;
      }
      configOptions.push({
        ...(option.currentValue ? { currentValue: option.currentValue } : {}),
        id: option.id,
        label: option.name?.trim() || option.id,
        options: choices.map(({ label, value }) => ({ label, value })),
      });
    }
  }

  let modeSource: 'config_option' | 'legacy_mode' | null = hasConfigModeOption
    ? 'config_option'
    : null;

  // Synthesize a `mode` config option if the agent reported `modes` separately,
  // tracking its legacy origin so updates call `session/set_mode`.
  if (!hasConfigModeOption && result.modes?.availableModes?.length) {
    const modeChoices = result.modes.availableModes
      .filter((mode) => typeof mode.id === 'string' && mode.id.trim())
      .map((mode) => ({
        label: mode.name?.trim() || mode.id.trim(),
        value: mode.id.trim(),
      }));
    if (modeChoices.length > 0) {
      modeSource = 'legacy_mode';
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
    capabilities: {
      configOptions,
      ...(defaultModelId ? { defaultModelId } : {}),
      models,
      runtimeKey,
      transport: 'acp',
    },
    modeSource,
    modelConfigId,
    modelSource,
  };
}

/**
 * Warm per-thread ACP session pool with LRU/idle eviction, crash recovery,
 * and live model / config-option capability caching.
 */
export class AcpSessionManager {
  private readonly sessions = new Map<string, AcpPooledSession>();
  private readonly liveSessions = new Set<AcpPooledSession>();
  private readonly inFlightProcesses = new Set<InFlightAcpProcess>();
  private readonly capabilityCache = new Map<
    AgentExternalRuntimeKey,
    CachedCapabilities
  >();
  /** What each runtime reported for its latest new session. */
  private readonly newSessionCapabilities = new Map<
    AgentExternalRuntimeKey,
    ExtractedSessionCapabilities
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
    baseSystemPrompt?: string;
    environment: NodeJS.ProcessEnv;
    isCancelled?: () => boolean;
    killProcessTree: (child: ChildProcess) => void;
    mcpServers: AcpHttpMcpServerConfig[];
    onAbortReady?: (abort: () => void) => void;
    resumeSessionId: string | null;
    runtime: DesktopCliAgentRuntimeDefinition;
    runtimeKey: AgentExternalRuntimeKey;
    spawnProcess: LocalAgentSpawnProcess;
    systemPrompt: string;
    threadId: string;
    workspaceDir: string;
  }): Promise<{ isReused: boolean; session: AcpPooledSession }> {
    const key = `${params.threadId}::${params.runtimeKey}::${params.workspaceDir}`;
    const mcpSignature = hashMcpServers(params.mcpServers);
    const promptSignature = hashText(
      params.baseSystemPrompt ?? params.systemPrompt,
    );
    const existing = this.sessions.get(key);
    const hasPromptChanged =
      existing !== undefined && existing.promptSignature !== promptSignature;

    if (
      existing &&
      !existing.inUse &&
      existing.client.isAlive() &&
      existing.mcpSignature === mcpSignature &&
      !hasPromptChanged
    ) {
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

    if (params.isCancelled?.()) {
      throw new AcpProcessError('ACP turn cancelled before spawn.');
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
    let isKilled = false;
    const abortSpawn = (): void => {
      if (isKilled) {
        return;
      }
      isKilled = true;
      client.dispose();
      params.killProcessTree(child);
    };
    const inFlight: InFlightAcpProcess = { abort: abortSpawn };
    this.inFlightProcesses.add(inFlight);
    params.onAbortReady?.(abortSpawn);

    try {
      const initResult = await client.initialize();
      if (initResult.protocolVersion !== ACP_PROTOCOL_VERSION) {
        throw new AcpProcessError(
          `ACP agent selected unsupported protocol version ${String(initResult.protocolVersion)}.`,
        );
      }
      if (params.isCancelled?.()) {
        throw new AcpProcessError('ACP turn cancelled during initialize.');
      }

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

      const { sessionResult, wasResumed } = await openOrResumeAcpSession({
        agentCapabilities,
        client,
        mcpServers: params.mcpServers,
        resumeSessionId: hasPromptChanged ? null : params.resumeSessionId,
        sessionMeta,
        workspaceDir: params.workspaceDir,
      });

      if (params.isCancelled?.()) {
        throw new AcpProcessError('ACP turn cancelled during session setup.');
      }

      const extracted = extractCapabilitiesFromSessionResult(
        params.runtimeKey,
        sessionResult,
      );
      const configuration = wasResumed
        ? this.recordRestoredSession(params.runtimeKey, extracted)
        : this.recordNewSession(params.runtimeKey, extracted);

      const pooled = this.registerPooledSession({
        agentCapabilities,
        child,
        client,
        configuration,
        currentModelId: extracted.capabilities.defaultModelId,
        key,
        killProcessTree: params.killProcessTree,
        mcpSignature,
        promptSignature,
        runtimeKey: params.runtimeKey,
        sessionId: sessionResult.sessionId,
        wasResumed,
      });
      return { isReused: false, session: pooled };
    } catch (error) {
      abortSpawn();
      throw error;
    } finally {
      this.inFlightProcesses.delete(inFlight);
    }
  }

  private recordNewSession(
    runtimeKey: AgentExternalRuntimeKey,
    extracted: ExtractedSessionCapabilities,
  ): ExtractedSessionCapabilities {
    this.newSessionCapabilities.set(runtimeKey, extracted);
    this.cacheExtractedCapabilities(runtimeKey, extracted);
    return extracted;
  }

  /**
   * A restored session reports the model it was left on, which may be an
   * earlier override, and may omit what it advertised when it was created. The
   * runtime default and anything omitted come from the latest new session.
   */
  private recordRestoredSession(
    runtimeKey: AgentExternalRuntimeKey,
    extracted: ExtractedSessionCapabilities,
  ): ExtractedSessionCapabilities {
    const known = this.newSessionCapabilities.get(runtimeKey);
    const { defaultModelId: _currentModelId, ...restored } =
      extracted.capabilities;
    const hasModels = restored.models.length > 0;
    const knownDefault = known?.capabilities.defaultModelId;
    const isDefaultOffered =
      !hasModels || restored.models.some((model) => model.id === knownDefault);
    const modelOrigin = hasModels || !known ? extracted : known;
    const configuration: ExtractedSessionCapabilities = {
      capabilities: {
        ...restored,
        ...(knownDefault && isDefaultOffered
          ? { defaultModelId: knownDefault }
          : {}),
      },
      modeSource: extracted.modeSource ?? known?.modeSource ?? null,
      modelConfigId: modelOrigin.modelConfigId,
      modelSource: modelOrigin.modelSource,
    };

    if (!this.getCachedCapabilities(runtimeKey)) {
      this.cacheExtractedCapabilities(runtimeKey, configuration);
    }
    return configuration;
  }

  private cacheExtractedCapabilities(
    runtimeKey: AgentExternalRuntimeKey,
    extracted: ExtractedSessionCapabilities,
  ): void {
    if (
      extracted.capabilities.models.length > 0 ||
      extracted.capabilities.configOptions.length > 0
    ) {
      this.capabilityCache.set(runtimeKey, {
        capabilities: extracted.capabilities,
        expiresAt: this.now() + this.capabilityCacheTtlMs,
      });
    }
  }

  private registerPooledSession(params: {
    agentCapabilities: AcpAgentCapabilities | undefined;
    child: ChildProcess;
    client: AcpStdioClient;
    configuration: ExtractedSessionCapabilities;
    currentModelId: string | undefined;
    key: string;
    killProcessTree: (child: ChildProcess) => void;
    mcpSignature: string;
    promptSignature: string;
    runtimeKey: AgentExternalRuntimeKey;
    sessionId: string;
    wasResumed: boolean;
  }): AcpPooledSession {
    const pooled: AcpPooledSession = {
      agentCapabilities: params.agentCapabilities,
      child: params.child,
      client: params.client,
      defaultModelId:
        params.configuration.capabilities.defaultModelId ??
        params.currentModelId,
      idleTimer: null,
      inUse: true,
      isEvicted: false,
      key: params.key,
      killProcessTree: params.killProcessTree,
      lastUsedAt: this.now(),
      mcpSignature: params.mcpSignature,
      modeSource: params.configuration.modeSource,
      modelConfigId: params.configuration.modelConfigId,
      modelId: params.currentModelId,
      modelSource: params.configuration.modelSource,
      promptSignature: params.promptSignature,
      runtimeKey: params.runtimeKey,
      sessionId: params.sessionId,
      wasResumed: params.wasResumed,
    };

    const currentAtKey = this.sessions.get(params.key);
    if (currentAtKey && !currentAtKey.inUse) {
      this.terminateSession(currentAtKey);
    }
    this.liveSessions.add(pooled);
    this.sessions.set(params.key, pooled);
    params.child.once('close', () => {
      if (!pooled.inUse) {
        this.terminateSession(pooled);
      }
    });
    return pooled;
  }

  releaseSession(session: AcpPooledSession, keepWarm: boolean): void {
    session.client.setTurnHandlers({});
    session.inUse = false;
    session.lastUsedAt = this.now();

    const current = this.sessions.get(session.key);
    if (
      current !== session ||
      !keepWarm ||
      !session.client.isAlive() ||
      session.isEvicted
    ) {
      this.terminateSession(session);
      return;
    }

    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
    }
    session.idleTimer = setTimeout(() => {
      if (!session.inUse) {
        this.terminateSession(session);
      }
    }, this.idleSessionTtlMs);
    session.idleTimer.unref();
    this.trimIdleSessions();
  }

  evictSession(key: string): void {
    const entry = this.sessions.get(key);
    if (!entry) {
      return;
    }
    this.terminateSession(entry);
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
    let isKilled = false;
    const abortProbe = (): void => {
      if (isKilled) {
        return;
      }
      isKilled = true;
      client.dispose();
      params.killProcessTree(child);
    };
    const inFlight: InFlightAcpProcess = { abort: abortProbe };
    this.inFlightProcesses.add(inFlight);
    try {
      const initResult = await client.initialize(PROBE_TIMEOUT_MS);
      if (initResult.protocolVersion !== ACP_PROTOCOL_VERSION) {
        throw new AcpProcessError(
          `ACP agent selected unsupported protocol version ${String(initResult.protocolVersion)}.`,
        );
      }
      const sessionResult = await client.createSession(
        { cwd: params.workspaceDir, mcpServers: [] },
        PROBE_TIMEOUT_MS,
      );
      const extracted = extractCapabilitiesFromSessionResult(
        params.runtimeKey,
        sessionResult,
      );
      const { capabilities } = extracted;
      this.newSessionCapabilities.set(params.runtimeKey, extracted);
      this.capabilityCache.set(params.runtimeKey, {
        capabilities,
        expiresAt: this.now() + this.capabilityCacheTtlMs,
      });
      return capabilities;
    } finally {
      this.inFlightProcesses.delete(inFlight);
      abortProbe();
    }
  }

  disposeAll(): void {
    for (const inFlight of [...this.inFlightProcesses]) {
      this.inFlightProcesses.delete(inFlight);
      inFlight.abort();
    }
    for (const session of [...this.liveSessions]) {
      if (session.inUse) {
        session.client.cancelSession(session.sessionId);
      }
      this.terminateSession(session);
    }
    this.sessions.clear();
  }

  private terminateSession(session: AcpPooledSession): void {
    if (this.sessions.get(session.key) === session) {
      this.sessions.delete(session.key);
    }
    this.liveSessions.delete(session);
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
    if (session.isEvicted) {
      return;
    }
    session.isEvicted = true;
    session.client.dispose();
    session.killProcessTree(session.child);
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

  private trimIdleSessions(): void {
    const idleSessions = [...this.sessions.values()]
      .filter((session) => !session.inUse)
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt);

    while (idleSessions.length > this.maxWarmSessions) {
      const oldest = idleSessions.shift();
      if (oldest) {
        this.evictSession(oldest.key);
      }
    }
  }
}
