import {
  type ChildProcess,
  type SpawnOptions,
  spawn,
} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  AGENT_EXTERNAL_RUNTIME_KEY_VALUES,
  AGENT_EXTERNAL_RUNTIME_THREAD_SOURCE,
  type AgentExternalRuntimeKey,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  DesktopCliAgentErrorCode,
  DesktopCliAgentEvent,
  IDesktopCliAgentMcpOutput,
  IDesktopCliAgentPermissionResponse,
  IDesktopCliAgentRuntimeCapabilities,
  IDesktopCliAgentToolCall,
  IDesktopCliAgentTurnEvent,
  IDesktopCliAgentTurnHandle,
  IDesktopCliAgentTurnRequest,
  IDesktopCloudAgentThread,
} from '@genfeedai/contracts/desktop';
import type {
  IAgentExternalTurnInput,
  IAgentExternalTurnToolCall,
} from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';
import type { AgentUiAction } from '@genfeedai/contracts/interfaces/ai/agent-ui-action.interface';
import {
  buildMcpOutputKey,
  getContentSpecialist,
  isContentSpecialistRole,
  type LocalControlPlaneServer,
  type McpGatewayTurnHandle,
  resolveProviderFeatures,
} from '@genfeedai/local-server';
import { AcpPermissionBroker } from './acp/acp-permission-broker';
import { AcpSessionManager } from './acp/acp-session-manager';
import {
  AcpProviderAdapter,
  type LocalAgentProviderAdapter,
  type LocalAgentTurnExecutionOutcome,
  StreamJsonCliProviderAdapter,
} from './acp/local-agent-provider.adapter';
import { removeStaleClaudeMcpConfigs } from './cli-agent-args.util';
import { buildCliAgentLaunchEnvironment } from './cli-agent-launch-environment.util';
import { parseDesktopCliAgentPageContext } from './cli-agent-page-context.util';
import {
  buildDesktopCliAgentSystemPrompt,
  DESKTOP_CLI_AGENT_CARDS_FINAL_READ_BUDGET_MS,
  DESKTOP_CLI_AGENT_IDLE_TIMEOUT_MS,
  DESKTOP_CLI_AGENT_KILL_GRACE_MS,
  DESKTOP_CLI_AGENT_MAX_PROMPT_LENGTH,
  DESKTOP_CLI_AGENT_MODEL_PATTERN,
  DESKTOP_CLI_AGENT_RUNTIMES,
  DESKTOP_CLI_AGENT_TURN_TIMEOUT_MS,
  type DesktopCliAgentRuntimeDefinition,
  GENFEED_MCP_TOKEN_ENV_VAR,
} from './cli-agent-runtime.constants';
import { buildDesktopToolPath } from './local-tools.util';
import {
  buildWorkspaceAgentPromptRule,
  isWorkspaceAgentPlatformSupported,
  resolveWorkspaceAgentFolder,
  WorkspaceAgentError,
} from './workspace-agent.util';

const GENFEED_KEY_PATTERN = /\bgf[cl]?_[A-Za-z0-9._-]+/g;
const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const WHITESPACE_RUNS_PATTERN = /\s+/g;

const TURN_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const ENTITY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_CONFIG_ENTRIES = 16;
const MAX_CONFIG_KEY_LENGTH = 64;
const MAX_CONFIG_VALUE_LENGTH = 256;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejects ASCII control characters in opaque ACP config IDs and values
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
/**
 * What local CLIs print when the requested model is not one the signed-in plan
 * can run (unknown name, or no access to it).
 */
const MODEL_FAILURE_PATTERN =
  /(issue with the selected model|model_not_found|unknown model|invalid model|model[^\n]{0,120}(?:not supported|not found|does not exist|may not exist|not available|no access|not have access))/i;

const AUTH_FAILURE_PATTERN =
  /(not logged in|please run \/login|log ?in|authenticat|unauthori[sz]ed|invalid api key|api key|oauth token|\b401\b|credentials)/i;

class DesktopCliAgentRequestError extends Error {}

/** The Genfeed API calls the runtime needs (implemented by DesktopCloudService). */
export interface DesktopCliAgentCloudClient {
  appendExternalAgentTurn(
    threadId: string,
    input: IAgentExternalTurnInput,
  ): Promise<IDesktopCloudAgentThread>;
  createAgentThread(input: {
    brandId: string | null;
    runtimeKey: IDesktopCliAgentTurnRequest['runtimeKey'];
    source: string;
    title: string;
  }): Promise<IDesktopCloudAgentThread>;
  getAgentThread(threadId: string): Promise<IDesktopCloudAgentThread>;
  /** The cards the server kept for the tools this turn has run so far. */
  getLocalTurnCards(threadId: string, turnId: string): Promise<AgentUiAction[]>;
}

export type DesktopCliAgentSpawn = (
  command: string,
  args: string[],
  options: SpawnOptions,
) => ChildProcess;

const MAX_CONCURRENT_CLI_AGENT_TURNS = 8;

type DesktopCliAgentLocalControlPlane = Pick<
  LocalControlPlaneServer,
  'bindTurn' | 'planThreadProviderSwitch' | 'recordRunFinish' | 'recordRunStart'
>;

export interface DesktopCliAgentRuntimeServiceOptions {
  cloud: DesktopCliAgentCloudClient;
  /**
   * Native confirmation for a project folder (first use, remembered after).
   * Without it a workspace session cannot start.
   */
  confirmWorkspaceFolder?: (folder: string) => Promise<boolean>;
  /** Overrides the home directory and platform (tests). */
  homeDir?: string;
  /**
   * Loopback local control-plane server. When present, every local CLI/ACP turn
   * routes MCP traffic through `/mcp/up/genfeed` using an ephemeral loopback
   * token so raw `gf_` credentials never reach child processes, and run state
   * is persisted in SQLite WAL.
   */
  localControlPlane?: DesktopCliAgentLocalControlPlane;
  platform?: NodeJS.Platform;
  /** Directories a project folder may never be or contain. */
  protectedDirs?: readonly string[];
  getMcpEndpoint: () => string;
  getSessionToken: () => string | null;
  idleTimeoutMs?: number;
  isCommandAvailable?: (command: string) => Promise<boolean>;
  killProcessTree?: (child: ChildProcess) => void;
  log?: (level: 'error' | 'info', message: string) => void;
  maxConcurrentTurns?: number;
  now?: () => Date;
  resolveAdapter?: (
    runtime: DesktopCliAgentRuntimeDefinition,
  ) => Promise<LocalAgentProviderAdapter>;
  spawnProcess?: DesktopCliAgentSpawn;
  turnTimeoutMs?: number;
  /** How long the last read of the kept cards may hold up saving the reply. */
  cardsFinalReadBudgetMs?: number;
  /** Private directory under the Electron userData dir. */
  workDir: string;
}

/** A turn still loading or creating its Genfeed thread (no process yet). */
interface PendingCliTurn {
  isCancelled: boolean;
}

interface ActiveCliTurn {
  cancel: (reason: 'cancelled' | 'timeout') => void;
  /** Reads of the kept cards run one after another, so the list only grows. */
  cardsRead: Promise<void>;
  /** A read is queued behind the running one: it will see everything kept so far. */
  isCardsReadQueued: boolean;
  /** The last read of the kept cards succeeded. */
  isCardsReadOk: boolean;
  /** Cards the renderer already has. */
  cardsSent: number;
  emit: (event: DesktopCliAgentEvent) => void;
  /** Structured MCP outputs intercepted inline by the local gateway. */
  gatewayOutputs: IDesktopCliAgentMcpOutput[];
  gatewayOutputKeys: Set<string>;
  idleTimer: NodeJS.Timeout | null;
  isFinished: boolean;
  request: IDesktopCliAgentTurnRequest;
  revokeGateway: (() => void) | null;
  runtime: DesktopCliAgentRuntimeDefinition;
  startedAt: string;
  threadId: string;
  turnTimer: NodeJS.Timeout | null;
}

function readOptionalEntityId(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  if (typeof value !== 'string' || !ENTITY_ID_PATTERN.test(value)) {
    throw new DesktopCliAgentRequestError(`Invalid ${field}.`);
  }

  return value;
}

/** Validates renderer input; the renderer is never trusted with CLI args. */
export function parseDesktopCliAgentTurnRequest(
  value: unknown,
): IDesktopCliAgentTurnRequest {
  if (!isRecord(value)) {
    throw new DesktopCliAgentRequestError('Invalid agent turn request.');
  }

  if (!isAgentExternalRuntimeKey(value.runtimeKey)) {
    throw new DesktopCliAgentRequestError('Unsupported local agent runtime.');
  }

  if (typeof value.turnId !== 'string' || !TURN_ID_PATTERN.test(value.turnId)) {
    throw new DesktopCliAgentRequestError('Invalid agent turn id.');
  }

  const prompt = typeof value.prompt === 'string' ? value.prompt.trim() : '';
  if (!prompt) {
    throw new DesktopCliAgentRequestError('Type a message first.');
  }

  if (prompt.length > DESKTOP_CLI_AGENT_MAX_PROMPT_LENGTH) {
    throw new DesktopCliAgentRequestError('That message is too long.');
  }

  const runtime = DESKTOP_CLI_AGENT_RUNTIMES[value.runtimeKey];
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  const isValidModel =
    !model ||
    (runtime.defaultTransport === 'acp'
      ? model.length <= MAX_CONFIG_VALUE_LENGTH &&
        !CONTROL_CHAR_PATTERN.test(model)
      : DESKTOP_CLI_AGENT_MODEL_PATTERN.test(model));
  if (!isValidModel) {
    throw new DesktopCliAgentRequestError('Invalid model name.');
  }

  const pageContext = parseDesktopCliAgentPageContext(value.pageContext);

  let configValues: Record<string, string> | undefined;
  if (isRecord(value.configValues)) {
    const entries = Object.entries(value.configValues);
    if (entries.length > MAX_CONFIG_ENTRIES) {
      throw new DesktopCliAgentRequestError('Too many agent runtime settings.');
    }
    const parsed: Record<string, string> = {};
    for (const [rawKey, entry] of entries) {
      if (entry === undefined || entry === null) {
        continue;
      }
      if (typeof entry !== 'string') {
        throw new DesktopCliAgentRequestError('Invalid agent runtime setting.');
      }
      const key = rawKey.trim();
      const val = entry.trim();
      if (!val) {
        continue;
      }
      if (
        !key ||
        key.length > MAX_CONFIG_KEY_LENGTH ||
        val.length > MAX_CONFIG_VALUE_LENGTH ||
        CONTROL_CHAR_PATTERN.test(key) ||
        CONTROL_CHAR_PATTERN.test(val)
      ) {
        throw new DesktopCliAgentRequestError('Invalid agent runtime setting.');
      }
      parsed[key] = val;
    }
    if (Object.keys(parsed).length > 0) {
      configValues = parsed;
    }
  }

  const specialistRole =
    value.specialistRole === undefined ||
    value.specialistRole === null ||
    value.specialistRole === ''
      ? null
      : isContentSpecialistRole(value.specialistRole)
        ? value.specialistRole
        : (() => {
            throw new DesktopCliAgentRequestError(
              'Unsupported content specialist role.',
            );
          })();

  return {
    brandId: readOptionalEntityId(value.brandId, 'brand id'),
    ...(configValues ? { configValues } : {}),
    ...(model ? { model } : {}),
    ...(pageContext ? { pageContext } : {}),
    prompt,
    runtimeKey: value.runtimeKey,
    ...(specialistRole ? { specialistRole } : {}),
    threadId: readOptionalEntityId(value.threadId, 'thread id'),
    turnId: value.turnId,
    ...(typeof value.workspaceFolder === 'string' &&
    value.workspaceFolder.trim()
      ? { workspaceFolder: value.workspaceFolder }
      : {}),
  };
}

/** Maps a raw CLI or ACP failure to an actionable message. */
export function classifyDesktopCliAgentFailure(
  runtime: DesktopCliAgentRuntimeDefinition,
  rawMessage: string,
  requestedModel?: string | null,
): { code: DesktopCliAgentErrorCode; message: string } {
  const message = rawMessage.trim();

  if (requestedModel && MODEL_FAILURE_PATTERN.test(message)) {
    return {
      code: 'model-unavailable',
      message: `${runtime.label} cannot run the model \`${requestedModel}\` on this computer. Pick another model for this thread, or choose the ${runtime.label} default. Genfeed does not switch to a hosted model on its own.`,
    };
  }

  if (AUTH_FAILURE_PATTERN.test(message)) {
    return {
      code: 'not-authenticated',
      message: `${runtime.label} is not signed in. Run \`${runtime.loginCommand}\` in a terminal (Genfeed Desktop has a ${runtime.label} terminal in the agent panel), then send your message again.`,
    };
  }

  return {
    code: 'process-failed',
    message: message
      ? `${runtime.label} failed: ${message.slice(0, 600)}`
      : `${runtime.label} stopped unexpectedly.`,
  };
}

function killDesktopCliProcessTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) {
    return;
  }

  const pid = child.pid;

  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }

  const signalTree = (signal: NodeJS.Signals): void => {
    try {
      // The CLI runs detached as its own process group leader.
      process.kill(-pid, signal);
    } catch {
      child.kill(signal);
    }
  };

  signalTree('SIGTERM');
  const forceKill = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      signalTree('SIGKILL');
    }
  }, DESKTOP_CLI_AGENT_KILL_GRACE_MS);
  forceKill.unref();
}

function redactSecrets(value: string): string {
  return value
    .replace(GENFEED_KEY_PATTERN, '[redacted]')
    .replace(BEARER_TOKEN_PATTERN, 'Bearer [redacted]');
}

function toPersistedToolCall(
  toolCall: IDesktopCliAgentToolCall,
): IAgentExternalTurnToolCall {
  const isFailed = toolCall.status !== 'completed';

  return {
    ...(toolCall.argsSummary ? { argsSummary: toolCall.argsSummary } : {}),
    ...(isFailed
      ? { error: toolCall.error ?? 'The tool call did not finish.' }
      : {}),
    name: toolCall.name,
    ...(toolCall.resultSummary
      ? { resultSummary: toolCall.resultSummary }
      : {}),
    status: isFailed ? 'failed' : 'completed',
  };
}

/**
 * Runs Genfeed agent turns on the user's own local CLIs (Antigravity, OpenCode,
 * Claude Code, Codex) over a unified ACP / streaming provider adapter layer.
 * Genfeed stays the system of record: the agent reaches brand context and
 * actions through the Genfeed MCP server with the desktop `gf_` key, and
 * each finished turn is appended to the Genfeed thread (no credit billing).
 */
export class DesktopCliAgentRuntimeService {
  private readonly permissionBroker = new AcpPermissionBroker();
  private readonly sessionManager = new AcpSessionManager();
  private readonly acpAdapter = new AcpProviderAdapter(
    this.sessionManager,
    this.permissionBroker,
  );
  private readonly streamAdapter = new StreamJsonCliProviderAdapter();
  private readonly turns = new Map<string, ActiveCliTurn>();
  private readonly pendingTurns = new Map<string, PendingCliTurn>();
  private readonly cardsFinalReadBudgetMs: number;
  private readonly idleTimeoutMs: number;
  private readonly killProcessTree: (child: ChildProcess) => void;
  private readonly maxConcurrentTurns: number;
  private readonly mcpConfigDir: string;
  private readonly now: () => Date;
  private readonly spawnProcess: DesktopCliAgentSpawn;
  private readonly turnTimeoutMs: number;
  private readonly workspaceDir: string;
  private workspaceDirPrepared = false;

  constructor(private readonly options: DesktopCliAgentRuntimeServiceOptions) {
    this.cardsFinalReadBudgetMs =
      options.cardsFinalReadBudgetMs ??
      DESKTOP_CLI_AGENT_CARDS_FINAL_READ_BUDGET_MS;
    this.idleTimeoutMs =
      options.idleTimeoutMs ?? DESKTOP_CLI_AGENT_IDLE_TIMEOUT_MS;
    this.killProcessTree = options.killProcessTree ?? killDesktopCliProcessTree;
    this.maxConcurrentTurns =
      options.maxConcurrentTurns ?? MAX_CONCURRENT_CLI_AGENT_TURNS;
    this.mcpConfigDir = path.join(options.workDir, 'mcp');
    this.now = options.now ?? (() => new Date());
    this.spawnProcess = options.spawnProcess ?? spawn;
    this.turnTimeoutMs =
      options.turnTimeoutMs ?? DESKTOP_CLI_AGENT_TURN_TIMEOUT_MS;
    this.workspaceDir = path.join(options.workDir, 'workspace');

    void removeStaleClaudeMcpConfigs(this.mcpConfigDir).catch(() => {
      // Best effort; each turn writes a fresh uniquely named file.
    });
  }

  hasActiveTurns(): boolean {
    return this.turns.size > 0 || this.pendingTurns.size > 0;
  }

  async startTurn(
    rawRequest: unknown,
    emit: (event: IDesktopCliAgentTurnEvent) => void,
  ): Promise<IDesktopCliAgentTurnHandle> {
    const request = parseDesktopCliAgentTurnRequest(rawRequest);

    if (
      this.turns.has(request.turnId) ||
      this.pendingTurns.has(request.turnId)
    ) {
      throw new DesktopCliAgentRequestError(
        'That agent turn is already running.',
      );
    }

    if (this.turns.size + this.pendingTurns.size >= this.maxConcurrentTurns) {
      throw new DesktopCliAgentRequestError(
        'Too many local agent turns are running at once. Wait for one to finish or stop an active turn.',
      );
    }

    const token = this.options.getSessionToken();
    if (!token) {
      throw new DesktopCliAgentRequestError(
        'Sign in to Genfeed in Desktop first. Your threads, brand context, and memory are stored in your Genfeed account.',
      );
    }

    const runtime = DESKTOP_CLI_AGENT_RUNTIMES[request.runtimeKey];
    // Registered before the API call so Stop during it is not lost.
    const pending: PendingCliTurn = { isCancelled: false };
    this.pendingTurns.set(request.turnId, pending);
    let thread: IDesktopCloudAgentThread;
    try {
      const workspaceFolder = request.workspaceFolder
        ? await this.prepareWorkspaceFolder(request.workspaceFolder, runtime)
        : null;

      thread = request.threadId
        ? await this.options.cloud.getAgentThread(request.threadId)
        : await this.options.cloud.createAgentThread({
            brandId: request.brandId ?? null,
            runtimeKey: request.runtimeKey,
            source: AGENT_EXTERNAL_RUNTIME_THREAD_SOURCE,
            title: request.prompt
              .replace(WHITESPACE_RUNS_PATTERN, ' ')
              .slice(0, 60),
          });

      if (pending.isCancelled) {
        this.options.log?.(
          'info',
          `cli agent turn cancelled before launch runtime=${request.runtimeKey} thread=${thread.id}`,
        );
        emit({
          event: { code: 'cancelled', message: 'Stopped.', type: 'error' },
          threadId: thread.id,
          turnId: request.turnId,
        });
        return { threadId: thread.id, turnId: request.turnId };
      }

      const switchPlan = this.options.localControlPlane
        ? this.options.localControlPlane.planThreadProviderSwitch({
            targetModel: request.model ?? null,
            targetRuntimeKey: request.runtimeKey,
            threadId: thread.id,
          })
        : null;
      const resumeSessionId =
        switchPlan !== null
          ? (switchPlan.resumeSessionId ??
            (thread.externalRuntime?.runtimeKey === request.runtimeKey
              ? thread.externalRuntime.sessionId
              : null))
          : thread.externalRuntime?.runtimeKey === request.runtimeKey
            ? thread.externalRuntime.sessionId
            : null;

      const baseSystemPrompt = buildDesktopCliAgentSystemPrompt({
        brandId: thread.brandId,
        organizationId: thread.organizationId,
        runtimeLabel: runtime.label,
        threadId: thread.id,
        ...(workspaceFolder
          ? {
              workspaceRule: buildWorkspaceAgentPromptRule({
                folder: workspaceFolder,
              }),
            }
          : {}),
      });
      const specialistPrompt = request.specialistRole
        ? getContentSpecialist(request.specialistRole).steeringPrompt
        : null;
      const systemPrompt = [
        baseSystemPrompt,
        specialistPrompt,
        switchPlan?.handoffPrompt ?? null,
      ]
        .filter((part): part is string => Boolean(part))
        .join('\n\n');

      await this.launch({
        emit: (event) =>
          emit({ event, threadId: thread.id, turnId: request.turnId }),
        isCancelled: () => pending.isCancelled,
        request,
        resumeSessionId,
        runtime,
        systemPrompt,
        threadId: thread.id,
        token,
        workspaceFolder,
      });

      return { threadId: thread.id, turnId: request.turnId };
    } finally {
      this.pendingTurns.delete(request.turnId);
    }
  }

  /**
   * A workspace session starts only where the operating system can confine
   * the shell to the folder, for a folder the user confirmed. Anything short
   * of that refuses the turn instead of running it without the boundary.
   */
  private async prepareWorkspaceFolder(
    requested: string,
    runtime: DesktopCliAgentRuntimeDefinition,
  ): Promise<string> {
    if (runtime.provider !== 'claude') {
      throw new DesktopCliAgentRequestError(
        `Working in a project folder is only available with Claude Code. ${runtime.label} turns have no access to this computer.`,
      );
    }

    if (!isWorkspaceAgentPlatformSupported(this.options.platform)) {
      throw new DesktopCliAgentRequestError(
        'Working in a project folder needs the Claude Code sandbox, which is not available on this operating system. The turn was not started.',
      );
    }

    let folder: string;
    try {
      folder = resolveWorkspaceAgentFolder(requested, {
        homeDir: this.options.homeDir,
        protectedDirs: [
          this.options.workDir,
          ...(this.options.protectedDirs ?? []),
        ],
      });
    } catch (error) {
      if (error instanceof WorkspaceAgentError) {
        throw new DesktopCliAgentRequestError(error.message);
      }
      throw error;
    }

    const isConfirmed = this.options.confirmWorkspaceFolder
      ? await this.options.confirmWorkspaceFolder(folder)
      : false;
    if (!isConfirmed) {
      throw new DesktopCliAgentRequestError(
        'Genfeed was not allowed to work in that folder.',
      );
    }

    return folder;
  }

  cancelTurn(turnId: unknown): void {
    if (typeof turnId !== 'string') {
      return;
    }

    const pending = this.pendingTurns.get(turnId);
    if (pending) {
      pending.isCancelled = true;
      return;
    }

    const turn = this.turns.get(turnId);
    if (!turn || turn.isFinished) {
      return;
    }

    turn.cancel('cancelled');
  }

  cancelAll(): void {
    for (const turnId of [...this.pendingTurns.keys(), ...this.turns.keys()]) {
      this.cancelTurn(turnId);
    }
  }

  dispose(): void {
    this.cancelAll();
    this.permissionBroker.disposeAll();
    this.sessionManager.disposeAll();
  }

  respondPermission(rawResponse: unknown): void {
    if (!isRecord(rawResponse)) {
      return;
    }

    const requestId =
      typeof rawResponse.requestId === 'string' ? rawResponse.requestId : '';
    const turnId =
      typeof rawResponse.turnId === 'string' ? rawResponse.turnId : '';
    const decision = rawResponse.decision;
    if (
      !requestId ||
      !turnId ||
      (decision !== 'allow-once' &&
        decision !== 'allow-always-workspace' &&
        decision !== 'deny')
    ) {
      return;
    }

    const response: IDesktopCliAgentPermissionResponse = {
      decision,
      ...(typeof rawResponse.optionId === 'string'
        ? { optionId: rawResponse.optionId }
        : {}),
      requestId,
      turnId,
    };
    this.permissionBroker.respond(response);
  }

  async listCapabilities(
    runtimeKey?: unknown,
    forceRefresh = false,
  ): Promise<IDesktopCliAgentRuntimeCapabilities[]> {
    const keys: AgentExternalRuntimeKey[] = isAgentExternalRuntimeKey(
      runtimeKey,
    )
      ? [runtimeKey]
      : [...AGENT_EXTERNAL_RUNTIME_KEY_VALUES];

    if (!this.workspaceDirPrepared) {
      await fs.promises.mkdir(this.workspaceDir, {
        mode: 0o700,
        recursive: true,
      });
      this.workspaceDirPrepared = true;
    }

    const environment: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: buildDesktopToolPath(),
    };
    delete environment.ELECTRON_RUN_AS_NODE;
    delete environment[GENFEED_MCP_TOKEN_ENV_VAR];

    const results: IDesktopCliAgentRuntimeCapabilities[] = [];
    for (const key of keys) {
      const runtime = DESKTOP_CLI_AGENT_RUNTIMES[key];
      const adapter = await this.resolveRuntimeAdapter(runtime);
      const features = resolveProviderFeatures({
        platform: this.options.platform,
        runtimeKey: key,
        transport: adapter.transport,
      });
      if (adapter.transport !== 'acp') {
        results.push({
          configOptions: [],
          features,
          models: [],
          runtimeKey: key,
          transport: 'cli-stream',
        });
        continue;
      }

      try {
        const capabilities = await this.sessionManager.probeCapabilities({
          environment,
          forceRefresh,
          killProcessTree: this.killProcessTree,
          runtime,
          runtimeKey: key,
          spawnProcess: this.spawnProcess,
          workspaceDir: this.workspaceDir,
        });
        results.push({ ...capabilities, features });
      } catch {
        // Provider binary absent or unauthenticated; omit live models gracefully.
      }
    }

    return results;
  }

  private async resolveRuntimeAdapter(
    runtime: DesktopCliAgentRuntimeDefinition,
  ): Promise<LocalAgentProviderAdapter> {
    if (this.options.resolveAdapter) {
      return this.options.resolveAdapter(runtime);
    }

    if (runtime.defaultTransport === 'acp') {
      return this.acpAdapter;
    }

    // Stream-first runtimes (Claude Code and Codex CLI) enforce no-folder
    // restrictions (`--tools ''`, read-only sandbox + `shell_tool=false`) and
    // OS-confined Claude workspace sandboxes (`--settings`) on the CLI stream
    // adapter; ACP wrappers do not carry those tool/sandbox flags.
    return this.streamAdapter;
  }

  private async launch(params: {
    emit: (event: DesktopCliAgentEvent) => void;
    isCancelled: () => boolean;
    request: IDesktopCliAgentTurnRequest;
    resumeSessionId: string | null;
    runtime: DesktopCliAgentRuntimeDefinition;
    systemPrompt: string;
    threadId: string;
    token: string;
    workspaceFolder: string | null;
  }): Promise<void> {
    const { request, runtime } = params;
    const mcpEndpoint = this.options.getMcpEndpoint();
    if (!this.workspaceDirPrepared) {
      await fs.promises.mkdir(this.workspaceDir, {
        mode: 0o700,
        recursive: true,
      });
      this.workspaceDirPrepared = true;
    }

    const environment = buildCliAgentLaunchEnvironment(params.workspaceFolder);
    const adapter = await this.resolveRuntimeAdapter(runtime);

    if (params.isCancelled()) {
      this.options.log?.(
        'info',
        `cli agent turn cancelled before launch runtime=${request.runtimeKey} thread=${params.threadId}`,
      );
      params.emit({ code: 'cancelled', message: 'Stopped.', type: 'error' });
      return;
    }

    let activeTurn: ActiveCliTurn | null = null;
    const startedAt = this.now().toISOString();
    const gatewayOutputs: IDesktopCliAgentMcpOutput[] = [];
    const gatewayOutputKeys = new Set<string>();
    let gatewayHandle: McpGatewayTurnHandle | null = null;
    const localControlPlane = this.options.localControlPlane;

    if (localControlPlane) {
      localControlPlane.recordRunStart({
        model: request.model ?? null,
        runtimeKey: request.runtimeKey,
        sessionId: params.resumeSessionId,
        specialistRole: request.specialistRole ?? null,
        startedAt,
        threadId: params.threadId,
        turnId: request.turnId,
        workspaceFolder: params.workspaceFolder,
      });
      gatewayHandle = localControlPlane.bindTurn({
        onOutputs: (outputs) => {
          for (const output of outputs) {
            const key = buildMcpOutputKey(output);
            if (!gatewayOutputKeys.has(key)) {
              gatewayOutputKeys.add(key);
              gatewayOutputs.push(output);
            }
          }
          if (activeTurn) {
            void this.queueCardsRead(activeTurn);
          }
        },
        threadId: params.threadId,
        turnId: request.turnId,
        upstreamEndpoint: mcpEndpoint,
        upstreamToken: params.token,
      });
    }

    if (localControlPlane) {
      params.emit({ phase: 'launching', type: 'startup-phase' });
    }
    let handle: Awaited<ReturnType<LocalAgentProviderAdapter['executeTurn']>>;
    try {
      handle = await adapter.executeTurn({
        activeWorkspaceRoot: params.workspaceFolder,
        classifyFailure: classifyDesktopCliAgentFailure,
        emit: (event) => {
          params.emit(event);
          if (event.type === 'tool-call-finished' && activeTurn) {
            void this.queueCardsRead(activeTurn);
          }
        },
        environment,
        homeDir: this.options.homeDir,
        isCancelled: params.isCancelled,
        killProcessTree: this.killProcessTree,
        mcpConfigDir: this.mcpConfigDir,
        mcpEndpoint: gatewayHandle ? gatewayHandle.endpoint : mcpEndpoint,
        onActivity: () => {
          if (activeTurn) {
            this.touchIdleTimer(activeTurn);
          }
        },
        redactSecrets,
        request,
        resumeSessionId: params.resumeSessionId,
        runtime,
        spawnProcess: this.spawnProcess,
        systemPrompt: params.systemPrompt,
        threadId: params.threadId,
        token: gatewayHandle ? gatewayHandle.turnToken : params.token,
        workspaceDir: this.workspaceDir,
        workspaceFolder: params.workspaceFolder,
      });
    } catch (error) {
      gatewayHandle?.revoke();
      localControlPlane?.recordRunFinish({
        completedAt: this.now().toISOString(),
        errorCode: 'process-failed',
        errorMessage: redactSecrets(
          error instanceof Error ? error.message : String(error),
        ),
        status: 'failed',
        turnId: request.turnId,
      });
      throw error;
    }

    if (params.isCancelled()) {
      gatewayHandle?.revoke();
      localControlPlane?.recordRunFinish({
        completedAt: this.now().toISOString(),
        errorCode: 'cancelled',
        errorMessage: 'Stopped.',
        status: 'cancelled',
        turnId: request.turnId,
      });
      handle.cancel('cancelled');
      void handle.resultPromise.catch(() => undefined);
      this.options.log?.(
        'info',
        `cli agent turn cancelled before launch runtime=${request.runtimeKey} thread=${params.threadId}`,
      );
      params.emit({ code: 'cancelled', message: 'Stopped.', type: 'error' });
      return;
    }

    const turn: ActiveCliTurn = {
      cancel: handle.cancel,
      cardsRead: Promise.resolve(),
      cardsSent: 0,
      emit: params.emit,
      gatewayOutputKeys,
      gatewayOutputs,
      idleTimer: null,
      isCardsReadOk: true,
      isCardsReadQueued: false,
      isFinished: false,
      request,
      revokeGateway: gatewayHandle ? gatewayHandle.revoke : null,
      runtime,
      startedAt,
      threadId: params.threadId,
      turnTimer: null,
    };
    activeTurn = turn;
    this.turns.set(request.turnId, turn);
    if (localControlPlane) {
      params.emit({ phase: 'ready', type: 'startup-phase' });
    }
    this.options.log?.(
      'info',
      `cli agent turn started runtime=${request.runtimeKey} transport=${adapter.transport} thread=${params.threadId} resume=${params.resumeSessionId ? 'yes' : 'no'}`,
    );

    turn.turnTimer = setTimeout(
      () => this.stopForTimeout(turn),
      this.turnTimeoutMs,
    );
    this.touchIdleTimer(turn);

    void handle.resultPromise.then(
      (outcome) => this.finish(turn, outcome),
      (error: unknown) =>
        this.finish(turn, {
          failure: classifyDesktopCliAgentFailure(
            runtime,
            redactSecrets(
              error instanceof Error ? error.message : String(error),
            ),
            request.model,
          ),
          sessionId: null,
          text: '',
          toolCalls: [],
        }),
    );
  }

  private touchIdleTimer(turn: ActiveCliTurn): void {
    if (turn.isFinished) {
      return;
    }
    if (turn.idleTimer) {
      clearTimeout(turn.idleTimer);
    }
    turn.idleTimer = setTimeout(
      () => this.stopForTimeout(turn),
      this.idleTimeoutMs,
    );
  }

  private stopForTimeout(turn: ActiveCliTurn): void {
    if (turn.isFinished) {
      return;
    }
    turn.cancel('timeout');
  }

  /**
   * Reads of the kept cards run one after another. A read already waiting
   * behind the running one will see everything kept so far, so a burst of
   * finished tools queues one read, not one each.
   */
  private queueCardsRead(turn: ActiveCliTurn): Promise<void> {
    if (turn.isCardsReadQueued) {
      return turn.cardsRead;
    }
    turn.isCardsReadQueued = true;
    turn.cardsRead = turn.cardsRead.then(() => {
      turn.isCardsReadQueued = false;
      return this.readCards(turn);
    });
    return turn.cardsRead;
  }

  /**
   * The last read before the reply is saved, which clears the kept cards. A
   * failed read is tried once more, and the whole wait is bounded so a stalled
   * cards endpoint never holds the turn or its Stop button.
   */
  private async readFinalCards(turn: ActiveCliTurn): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const budget = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.cardsFinalReadBudgetMs);
    });
    let isDrained = false;
    const drain = (async () => {
      await this.queueCardsRead(turn);
      if (!turn.isCardsReadOk) {
        await this.queueCardsRead(turn);
      }
      isDrained = true;
    })();
    try {
      await Promise.race([drain, budget]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!isDrained || !turn.isCardsReadOk) {
      this.options.log?.(
        'error',
        `cli agent turn cards may be missing from the live view thread=${turn.threadId}; they are saved with the reply`,
      );
    }
  }

  private async readCards(turn: ActiveCliTurn): Promise<void> {
    try {
      const uiActions = await this.options.cloud.getLocalTurnCards(
        turn.threadId,
        turn.request.turnId,
      );
      turn.isCardsReadOk = true;
      if (uiActions.length > turn.cardsSent) {
        turn.cardsSent = uiActions.length;
        turn.emit({ type: 'cards', uiActions });
      }
    } catch (error) {
      turn.isCardsReadOk = false;
      // The cards are saved with the reply either way; a missed live read
      // only delays them.
      this.options.log?.(
        'error',
        `cli agent turn cards could not be read thread=${turn.threadId}: ${
          error instanceof Error ? redactSecrets(error.message) : 'failed'
        }`,
      );
    }
  }

  private async finish(
    turn: ActiveCliTurn,
    outcome: LocalAgentTurnExecutionOutcome,
  ): Promise<void> {
    if (turn.isFinished) {
      return;
    }

    turn.isFinished = true;
    turn.revokeGateway?.();
    if (turn.turnTimer) clearTimeout(turn.turnTimer);
    if (turn.idleTimer) clearTimeout(turn.idleTimer);
    this.turns.delete(turn.request.turnId);

    const completedAt = this.now().toISOString();

    if (outcome.failure) {
      this.options.localControlPlane?.recordRunFinish({
        completedAt,
        errorCode: outcome.failure.code,
        errorMessage: outcome.failure.message,
        model: outcome.model ?? turn.request.model ?? null,
        sessionId: outcome.sessionId,
        status: outcome.failure.code === 'cancelled' ? 'cancelled' : 'failed',
        turnId: turn.request.turnId,
      });
      this.options.log?.(
        'error',
        `cli agent turn failed runtime=${turn.request.runtimeKey} code=${outcome.failure.code}`,
      );
      turn.emit({ ...outcome.failure, type: 'error' });
      return;
    }

    const effectiveModel = outcome.model ?? turn.request.model;
    this.options.localControlPlane?.recordRunFinish({
      completedAt,
      model: effectiveModel ?? null,
      sessionId: outcome.sessionId,
      status: 'completed',
      turnId: turn.request.turnId,
    });
    let isPersisted = true;
    let persistError: string | undefined;

    // Saving the reply takes the kept cards with it, so read them one last
    // time before.
    await this.readFinalCards(turn);

    try {
      await this.options.cloud.appendExternalAgentTurn(turn.threadId, {
        assistantMessage: outcome.text,
        completedAt,
        ...(effectiveModel ? { model: effectiveModel } : {}),
        runtimeKey: turn.request.runtimeKey,
        ...(outcome.sessionId ? { sessionId: outcome.sessionId } : {}),
        startedAt: turn.startedAt,
        toolCalls: outcome.toolCalls.map(toPersistedToolCall),
        turnId: turn.request.turnId,
        ...(outcome.usage ? { usage: outcome.usage } : {}),
        userMessage: turn.request.prompt,
      });
    } catch (persistFailure) {
      isPersisted = false;
      persistError =
        persistFailure instanceof Error
          ? redactSecrets(persistFailure.message)
          : 'The turn could not be saved to Genfeed.';
      this.options.log?.(
        'error',
        `cli agent turn could not be saved thread=${turn.threadId}: ${persistError}`,
      );
    }

    const mergedOutputs: IDesktopCliAgentMcpOutput[] = [...turn.gatewayOutputs];
    const seenOutputKeys = new Set(turn.gatewayOutputKeys);
    for (const output of outcome.mcpOutputs ?? []) {
      const key = buildMcpOutputKey(output);
      if (!seenOutputKeys.has(key)) {
        seenOutputKeys.add(key);
        mergedOutputs.push(output);
      }
    }

    turn.emit({
      isPersisted,
      ...(mergedOutputs.length > 0 ? { mcpOutputs: mergedOutputs } : {}),
      ...(persistError ? { persistError } : {}),
      sessionId: outcome.sessionId,
      text: outcome.text,
      toolCalls: outcome.toolCalls,
      type: 'completed',
      ...(outcome.usage ? { usage: outcome.usage } : {}),
    });
  }
}
