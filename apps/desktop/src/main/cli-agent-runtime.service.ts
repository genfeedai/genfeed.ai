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
  DesktopCliAgentEvent,
  DesktopCliAgentPermissionOutcome,
  IDesktopCliAgentPermissionResponse,
  IDesktopCliAgentRuntimeCapabilities,
  IDesktopCliAgentTurnEvent,
  IDesktopCliAgentTurnHandle,
  IDesktopCliAgentTurnRequest,
  IDesktopCloudAgentThread,
} from '@genfeedai/contracts/desktop';
import type { IAgentExternalTurnInput } from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';
import {
  type LocalControlPlaneServer,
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
import {
  bindCliAgentGateway,
  type CliAgentGateway,
} from './cli-agent-gateway.util';
import { planCliAgentLaunchContext } from './cli-agent-launch-context.util';
import { buildCliAgentLaunchEnvironment } from './cli-agent-launch-environment.util';
import {
  CliAgentLiveFeed,
  type CliAgentLiveFeedClient,
} from './cli-agent-live-feed';
import { CliAgentModelCatalog } from './cli-agent-model-catalog';
import { createToolTextCleaner } from './cli-agent-outgoing-text.util';
import {
  DESKTOP_CLI_AGENT_CARDS_FINAL_READ_BUDGET_MS,
  DESKTOP_CLI_AGENT_IDLE_TIMEOUT_MS,
  DESKTOP_CLI_AGENT_RUNTIMES,
  DESKTOP_CLI_AGENT_TURN_TIMEOUT_MS,
  type DesktopCliAgentRuntimeDefinition,
} from './cli-agent-runtime.constants';
import {
  classifyDesktopCliAgentFailure,
  DesktopCliAgentRequestError,
  killDesktopCliProcessTree,
  parseDesktopCliAgentTurnRequest,
  toPersistedToolCall,
} from './cli-agent-runtime-request.util';
import {
  CliAgentTurnCards,
  type CliAgentTurnCardsClient,
} from './cli-agent-turn-cards';
import {
  type CliAgentTurnHold,
  type CliAgentTurnHoldClient,
  type CliAgentTurnStartClient,
  holdCliAgentThread,
} from './cli-agent-turn-hold';
import {
  type CliAgentWorkspaceFolderOptions,
  confirmCliAgentWorkspaceFolder,
} from './cli-agent-workspace-folder.util';
import type { DesktopCloudThreadMessage } from './cloud.service';
import type { DesktopDevice } from './desktop-device.service';
import type { DesktopRemotePermissions } from './desktop-remote-permissions';

export { classifyDesktopCliAgentFailure, parseDesktopCliAgentTurnRequest };

const GENFEED_KEY_PATTERN = /\bgf[cl]?_[A-Za-z0-9._-]+/g;
const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const WHITESPACE_RUNS_PATTERN = /\s+/g;

function redactSecrets(value: string): string {
  return value
    .replace(GENFEED_KEY_PATTERN, '[redacted]')
    .replace(BEARER_TOKEN_PATTERN, 'Bearer [redacted]');
}

/** The Genfeed API calls the runtime needs (implemented by DesktopCloudService). */
export interface DesktopCliAgentCloudClient
  extends CliAgentLiveFeedClient,
    CliAgentTurnCardsClient,
    CliAgentTurnHoldClient,
    CliAgentTurnStartClient {
  appendExternalAgentTurn(
    threadId: string,
    input: IAgentExternalTurnInput,
  ): Promise<IDesktopCloudAgentThread>;
  createAgentThread(input: {
    brandId: string | null;
    modelChoices?: IDesktopCliAgentTurnRequest['modelChoices'];
    runtimeKey: IDesktopCliAgentTurnRequest['runtimeKey'];
    source: string;
    title: string;
  }): Promise<IDesktopCloudAgentThread>;
  getAgentThread(threadId: string): Promise<IDesktopCloudAgentThread>;
  getAgentThreadMessages(
    threadId: string,
  ): Promise<DesktopCloudThreadMessage[]>;
}

export type DesktopCliAgentSpawn = (
  command: string,
  args: string[],
  options: SpawnOptions,
) => ChildProcess;

const MAX_CONCURRENT_CLI_AGENT_TURNS = 8;

type DesktopCliAgentLocalControlPlane = Pick<
  LocalControlPlaneServer,
  | 'appendEphemeralOutput'
  | 'bindTurn'
  | 'planThreadProviderSwitch'
  | 'recordRunFinish'
  | 'recordRunStart'
>;

/** What a turn may ask at this computer before it starts. */
export type DesktopCliAgentTurnQuestions = Pick<
  DesktopCliAgentRuntimeServiceOptions,
  'confirmContinueHere' | 'confirmWorkspaceFolder'
>;

export interface DesktopCliAgentRuntimeServiceOptions
  extends CliAgentWorkspaceFolderOptions {
  cloud: DesktopCliAgentCloudClient;
  /**
   * Loopback local control-plane server. Every local CLI/ACP turn
   * routes MCP traffic through `/mcp/up/genfeed` using an ephemeral loopback
   * token so raw `gf_` credentials never reach child processes, and run state
   * is persisted in SQLite WAL.
   */
  localControlPlane: DesktopCliAgentLocalControlPlane;
  /** Asks the member to move a thread here from another computer. */
  confirmContinueHere?: () => Promise<boolean>;
  getDevice: () => Promise<DesktopDevice>;
  onDeviceRemoved?: () => Promise<void>;
  /** How often a running turn renews its hold on the thread (tests). */
  holdRenewMs?: number;
  getMcpEndpoint: () => string;
  getSessionToken: () => string | null;
  idleTimeoutMs?: number;
  isCommandAvailable?: (command: string) => Promise<boolean>;
  killProcessTree?: (child: ChildProcess) => void;
  log?: (level: 'error' | 'info', message: string) => void;
  maxConcurrentTurns?: number;
  now?: () => Date;
  permissionObserver?: Pick<DesktopRemotePermissions, 'opened' | 'settled'>;
  resolveAdapter?: (
    runtime: DesktopCliAgentRuntimeDefinition,
  ) => Promise<LocalAgentProviderAdapter>;
  spawnProcess?: DesktopCliAgentSpawn;
  turnTimeoutMs?: number;
  /** How long the last read of the kept cards may hold up saving the reply. */
  cardsFinalReadBudgetMs?: number;
}

/** A turn still loading or creating its Genfeed thread (no process yet). */
interface PendingCliTurn {
  isCancelled: boolean;
}

interface ActiveCliTurn {
  /** Cleans what a tool call says before it leaves the computer. */
  cleanToolText: (value: string) => string;
  isCurrent: () => boolean;
  cancel: (reason: 'cancelled' | 'timeout') => void;
  cards: CliAgentTurnCards;
  emit: (event: DesktopCliAgentEvent) => void;
  /** Structured MCP outputs intercepted inline by the local gateway. */
  gatewayHandle: CliAgentGateway;
  /** Null when the server predates holds. */
  hold: CliAgentTurnHold | null;
  idleTimer: NodeJS.Timeout | null;
  /** Shows the turn on other clients. Null when the thread is not held. */
  liveFeed: CliAgentLiveFeed | null;
  isFinished: boolean;
  request: IDesktopCliAgentTurnRequest;
  runtime: DesktopCliAgentRuntimeDefinition;
  startedAt: string;
  threadId: string;
  turnTimer: NodeJS.Timeout | null;
}

/**
 * Runs Genfeed agent turns on the user's own local CLIs (Antigravity, OpenCode,
 * Claude Code, Codex) over a unified ACP / streaming provider adapter layer.
 * Genfeed stays the system of record: the agent reaches brand context and
 * actions through the Genfeed MCP server with the desktop `gf_` key, and
 * each finished turn is appended to the Genfeed thread (no credit billing).
 */
export class DesktopCliAgentRuntimeService {
  private readonly permissionBroker = new AcpPermissionBroker({
    onOpened: (prompt) => this.options.permissionObserver?.opened(prompt),
    onSettled: (requestId) =>
      this.options.permissionObserver?.settled(requestId),
  });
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
  private readonly modelCatalog: CliAgentModelCatalog;
  private readonly now: () => Date;
  private readonly spawnProcess: DesktopCliAgentSpawn;
  private readonly turnTimeoutMs: number;
  private readonly workspaceDir: string;
  private workspaceDirPrepared = false;
  private sessionGeneration = 0;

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
    this.modelCatalog = new CliAgentModelCatalog({
      killProcessTree: this.killProcessTree,
      spawnProcess: this.spawnProcess,
      workspaceDir: this.workspaceDir,
    });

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
    questions: DesktopCliAgentTurnQuestions = this.options,
  ): Promise<IDesktopCliAgentTurnHandle> {
    const request = parseDesktopCliAgentTurnRequest(rawRequest);
    const generation = this.sessionGeneration;
    const isCurrent = () => generation === this.sessionGeneration;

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
    let hold: CliAgentTurnHold | null = null;
    try {
      const workspaceFolder = request.workspaceFolder
        ? await confirmCliAgentWorkspaceFolder(
            request.workspaceFolder,
            runtime,
            { ...this.options, ...questions },
          )
        : null;

      if (!isCurrent())
        throw new DesktopCliAgentRequestError('Session changed.');
      thread = request.threadId
        ? await this.options.cloud.getAgentThread(request.threadId)
        : await this.options.cloud.createAgentThread({
            brandId: request.brandId ?? null,
            ...(request.modelChoices
              ? { modelChoices: request.modelChoices }
              : {}),
            runtimeKey: request.runtimeKey,
            source: AGENT_EXTERNAL_RUNTIME_THREAD_SOURCE,
            title: request.prompt
              .replace(WHITESPACE_RUNS_PATTERN, ' ')
              .slice(0, 60),
          });

      if (!isCurrent())
        throw new DesktopCliAgentRequestError('Session changed.');
      if (!pending.isCancelled) {
        hold = await holdCliAgentThread(
          { ...this.options, ...questions },
          thread.id,
          request.turnId,
        );
      }
      if (!isCurrent())
        throw new DesktopCliAgentRequestError('Session changed.');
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

      const switchPlan =
        this.options.localControlPlane.planThreadProviderSwitch({
          targetModel: request.model ?? null,
          targetRuntimeKey: request.runtimeKey,
          threadId: thread.id,
        });
      // Read under the hold, so no other turn can add to it meanwhile.
      const messages = request.threadId
        ? await this.options.cloud.getAgentThreadMessages(thread.id)
        : [];
      const { prompt, resumeSessionId, systemPrompt } =
        planCliAgentLaunchContext({
          messages,
          deviceId: hold?.deviceId ?? null,
          request,
          runtimeLabel: runtime.label,
          switchPlan,
          thread,
          workspaceFolder,
        });

      await this.launch({
        emit: (event) => {
          if (isCurrent())
            emit({ event, threadId: thread.id, turnId: request.turnId });
        },
        hold,
        isCurrent,
        isCancelled: () => pending.isCancelled,
        prompt,
        request: { ...request, brandId: thread.brandId },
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
      if (hold && !hold.isHandedOver) {
        if (isCurrent()) void hold.release();
        else hold.stop();
      }
    }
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
    this.sessionGeneration++;
    this.cancelAll();
    this.permissionBroker.disposeAll();
    this.sessionManager.disposeAll();
    this.modelCatalog.disposeAll();
  }

  respondPermission(rawResponse: unknown): DesktopCliAgentPermissionOutcome {
    if (!isRecord(rawResponse)) {
      throw new Error('Invalid permission response.');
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
      throw new Error('Invalid permission response.');
    }

    const response: IDesktopCliAgentPermissionResponse = {
      decision,
      ...(typeof rawResponse.optionId === 'string'
        ? { optionId: rawResponse.optionId }
        : {}),
      requestId,
      turnId,
    };
    return this.permissionBroker.respond(response);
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
    const generation = this.sessionGeneration;
    // Checked after every wait, so a disposed service never starts a process.
    const assertCurrent = (): void => {
      if (generation !== this.sessionGeneration) {
        throw new DesktopCliAgentRequestError('Session changed.');
      }
    };

    await this.prepareWorkspaceDir();

    const environment = buildCliAgentLaunchEnvironment(null);

    const results: IDesktopCliAgentRuntimeCapabilities[] = [];
    for (const key of keys) {
      const runtime = DESKTOP_CLI_AGENT_RUNTIMES[key];
      const adapter = await this.resolveRuntimeAdapter(runtime);
      assertCurrent();
      const features = resolveProviderFeatures({
        platform: this.options.platform,
        runtimeKey: key,
        transport: adapter.transport,
      });
      if (adapter.transport !== 'acp') {
        results.push({
          configOptions: [],
          features,
          models:
            runtime.provider === 'claude' || runtime.provider === 'codex'
              ? await this.modelCatalog.list(
                  runtime.provider,
                  environment,
                  forceRefresh,
                )
              : [],
          runtimeKey: key,
          transport: 'cli-stream',
        });
        assertCurrent();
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
      assertCurrent();
    }

    return results;
  }

  private async prepareWorkspaceDir(): Promise<void> {
    if (this.workspaceDirPrepared) return;
    await fs.promises.mkdir(this.workspaceDir, {
      mode: 0o700,
      recursive: true,
    });
    this.workspaceDirPrepared = true;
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
    isCurrent: () => boolean;
    emit: (event: DesktopCliAgentEvent) => void;
    hold: CliAgentTurnHold | null;
    isCancelled: () => boolean;
    /** What the CLI gets: the member's message, with history it lacks. */
    prompt: string;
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
    await this.prepareWorkspaceDir();

    const environment = buildCliAgentLaunchEnvironment(params.workspaceFolder);
    const adapter = await this.resolveRuntimeAdapter(runtime);

    if (!params.isCurrent()) return;
    if (params.isCancelled()) {
      this.reportCancelledLaunch(params);
      return;
    }

    let activeTurn: ActiveCliTurn | null = null;
    const startedAt = this.now().toISOString();
    const localControlPlane = this.options.localControlPlane;
    const gatewayHandle = bindCliAgentGateway(
      localControlPlane,
      { ...params, mcpEndpoint, startedAt },
      () => {
        if (activeTurn) void activeTurn.cards.queueRead();
      },
    );

    const { hold } = params;
    const cleanToolText = createToolTextCleaner({
      folders: [params.workspaceFolder, request.workspaceFolder],
      homeDir: this.options.homeDir,
      redactSecrets,
    });
    const liveFeed =
      hold &&
      new CliAgentLiveFeed({
        cleanToolText,
        client: this.options.cloud,
        fence: hold.fence,
        onState: (state) => hold.apply(state),
        redactSecrets,
        threadId: params.threadId,
        turnId: request.turnId,
      });

    params.emit({ phase: 'launching', type: 'startup-phase' });
    let handle: Awaited<ReturnType<LocalAgentProviderAdapter['executeTurn']>>;
    try {
      handle = await adapter.executeTurn({
        activeWorkspaceRoot: params.workspaceFolder,
        classifyFailure: classifyDesktopCliAgentFailure,
        emit: (event) => {
          if (!params.isCurrent()) return;
          this.recordOutput(request.turnId, event);
          params.emit(event);
          liveFeed?.push(event);
          if (event.type === 'tool-call-finished' && activeTurn) {
            void activeTurn.cards.queueRead();
          }
        },
        environment,
        homeDir: this.options.homeDir,
        isCancelled: params.isCancelled,
        killProcessTree: this.killProcessTree,
        mcpConfigDir: this.mcpConfigDir,
        mcpEndpoint: gatewayHandle.endpoint,
        onActivity: () => {
          if (activeTurn) {
            this.touchIdleTimer(activeTurn);
          }
        },
        redactSecrets,
        request: { ...request, prompt: params.prompt },
        resumeSessionId: params.resumeSessionId,
        runtime,
        spawnProcess: this.spawnProcess,
        ...(gatewayHandle.studioEndpoint
          ? { studioMcpEndpoint: gatewayHandle.studioEndpoint }
          : {}),
        systemPrompt: params.systemPrompt,
        threadId: params.threadId,
        token: gatewayHandle.turnToken,
        workspaceDir: this.workspaceDir,
        workspaceFolder: params.workspaceFolder,
      });
    } catch (error) {
      if (!params.isCurrent()) return;
      gatewayHandle.revoke();
      localControlPlane.recordRunFinish({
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

    if (!params.isCurrent()) {
      handle.cancel('cancelled');
      void handle.resultPromise.catch(() => undefined);
      return;
    }
    if (params.isCancelled()) {
      gatewayHandle.revoke();
      localControlPlane.recordRunFinish({
        completedAt: this.now().toISOString(),
        errorCode: 'cancelled',
        errorMessage: 'Stopped.',
        status: 'cancelled',
        turnId: request.turnId,
      });
      handle.cancel('cancelled');
      void handle.resultPromise.catch(() => undefined);
      this.reportCancelledLaunch(params);
      return;
    }

    activeTurn = this.registerActiveTurn({
      cleanToolText,
      isCurrent: params.isCurrent,
      adapter,
      emit: params.emit,
      gatewayHandle,
      handle,
      hold,
      liveFeed,
      request,
      resumeSessionId: params.resumeSessionId,
      runtime,
      startedAt,
      threadId: params.threadId,
    });
  }

  /** Keeps what the CLI just wrote for this computer's own run log. */
  private recordOutput(turnId: string, event: DesktopCliAgentEvent): void {
    const text =
      event.type === 'text-delta'
        ? event.text
        : event.type === 'tool-call-finished'
          ? event.toolCall.resultSummary
          : undefined;
    if (!text) return;
    this.options.localControlPlane.appendEphemeralOutput(
      turnId,
      redactSecrets(text),
    );
  }

  private reportCancelledLaunch(turn: {
    emit: (event: DesktopCliAgentEvent) => void;
    request: IDesktopCliAgentTurnRequest;
    threadId: string;
  }): void {
    this.options.log?.(
      'info',
      `cli agent turn cancelled before launch runtime=${turn.request.runtimeKey} thread=${turn.threadId}`,
    );
    turn.emit({ code: 'cancelled', message: 'Stopped.', type: 'error' });
  }

  private registerActiveTurn(params: {
    cleanToolText: ActiveCliTurn['cleanToolText'];
    isCurrent: () => boolean;
    adapter: LocalAgentProviderAdapter;
    emit: (event: DesktopCliAgentEvent) => void;
    gatewayHandle: CliAgentGateway;
    hold: CliAgentTurnHold | null;
    liveFeed: CliAgentLiveFeed | null;
    handle: Awaited<ReturnType<LocalAgentProviderAdapter['executeTurn']>>;
    request: IDesktopCliAgentTurnRequest;
    resumeSessionId: string | null;
    runtime: DesktopCliAgentRuntimeDefinition;
    startedAt: string;
    threadId: string;
  }): ActiveCliTurn {
    const turn: ActiveCliTurn = {
      cleanToolText: params.cleanToolText,
      isCurrent: params.isCurrent,
      cancel: params.handle.cancel,
      cards: new CliAgentTurnCards({
        client: this.options.cloud,
        emit: params.emit,
        finalReadBudgetMs: this.cardsFinalReadBudgetMs,
        isCurrent: params.isCurrent,
        log: this.options.log,
        redactSecrets,
        threadId: params.threadId,
        turnId: params.request.turnId,
      }),
      emit: params.emit,
      gatewayHandle: params.gatewayHandle,
      hold: params.hold,
      idleTimer: null,
      isFinished: false,
      liveFeed: params.liveFeed,
      request: params.request,
      runtime: params.runtime,
      startedAt: params.startedAt,
      threadId: params.threadId,
      turnTimer: null,
    };
    this.turns.set(params.request.turnId, turn);
    if (params.hold) {
      params.hold.isHandedOver = true;
      params.hold.onEnd(() => turn.cancel('cancelled'));
    }
    params.liveFeed?.open({
      ...(params.request.model ? { model: params.request.model } : {}),
      runtimeKey: params.request.runtimeKey,
      userMessage: params.request.prompt,
    });
    params.emit({ phase: 'ready', type: 'startup-phase' });
    this.options.log?.(
      'info',
      `cli agent turn started runtime=${params.request.runtimeKey} transport=${params.adapter.transport} thread=${params.threadId} resume=${params.resumeSessionId ? 'yes' : 'no'}`,
    );

    turn.turnTimer = setTimeout(
      () => this.stopForTimeout(turn),
      this.turnTimeoutMs,
    );
    this.touchIdleTimer(turn);

    void params.handle.resultPromise.then(
      (outcome) => this.finish(turn, outcome),
      (error: unknown) =>
        this.finish(turn, {
          failure: classifyDesktopCliAgentFailure(
            params.runtime,
            redactSecrets(
              error instanceof Error ? error.message : String(error),
            ),
            params.request.model,
          ),
          sessionId: null,
          text: '',
          toolCalls: [],
        }),
    );

    return turn;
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

  private async finish(
    turn: ActiveCliTurn,
    outcome: LocalAgentTurnExecutionOutcome,
  ): Promise<void> {
    if (turn.isFinished) {
      return;
    }

    turn.isFinished = true;
    if (turn.isCurrent()) turn.gatewayHandle.revoke();
    if (turn.turnTimer) clearTimeout(turn.turnTimer);
    if (turn.idleTimer) clearTimeout(turn.idleTimer);
    this.turns.delete(turn.request.turnId);
    const liveFeedClosed = turn.liveFeed?.close();
    if (!turn.isCurrent()) {
      turn.hold?.stop();
      return;
    }

    const completedAt = this.now().toISOString();

    if (outcome.failure) {
      this.options.localControlPlane.recordRunFinish({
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
      // Stop answers at once; the save follows.
      turn.emit({ ...outcome.failure, type: 'error' });
      await liveFeedClosed;
      await this.saveIncompleteTurn(turn, outcome, completedAt);
      return;
    }

    const effectiveModel = outcome.model ?? turn.request.model;
    this.options.localControlPlane.recordRunFinish({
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
    await Promise.all([turn.cards.readFinal(), liveFeedClosed]);
    if (!turn.isCurrent()) {
      turn.hold?.stop();
      return;
    }

    try {
      await this.options.cloud.appendExternalAgentTurn(turn.threadId, {
        assistantMessage: outcome.text,
        completedAt,
        ...(turn.hold ? { fence: turn.hold.fence } : {}),
        ...(effectiveModel ? { model: effectiveModel } : {}),
        runtimeKey: turn.request.runtimeKey,
        ...(outcome.sessionId ? { sessionId: outcome.sessionId } : {}),
        startedAt: turn.startedAt,
        toolCalls: outcome.toolCalls.map((toolCall) =>
          toPersistedToolCall(toolCall, turn.cleanToolText),
        ),
        turnId: turn.request.turnId,
        ...(outcome.usage ? { usage: outcome.usage } : {}),
        userMessage: turn.request.prompt,
      });
      turn.hold?.stop();
    } catch (persistFailure) {
      void turn.hold?.release();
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

    const mergedOutputs = turn.gatewayHandle.mergeOutputs(
      outcome.mcpOutputs ?? [],
    );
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

  /**
   * Saves what a stopped or failed turn did, so the member's message and the
   * partial reply are there on every client. A turn that never got going (CLI
   * missing, signed out, unknown model) has nothing to keep. The failure text
   * is not sent: it can name local paths.
   */
  private async saveIncompleteTurn(
    turn: ActiveCliTurn,
    outcome: LocalAgentTurnExecutionOutcome,
    completedAt: string,
  ): Promise<void> {
    const code = outcome.failure?.code;
    if (
      code !== 'cancelled' &&
      code !== 'timeout' &&
      code !== 'process-failed'
    ) {
      await turn.hold?.release();
      return;
    }

    const model = outcome.model ?? turn.request.model;
    try {
      await this.options.cloud.appendExternalAgentTurn(turn.threadId, {
        assistantMessage: redactSecrets(outcome.text),
        completedAt,
        ...(turn.hold ? { fence: turn.hold.fence } : {}),
        ...(model ? { model } : {}),
        outcome: code === 'cancelled' ? 'stopped' : 'failed',
        runtimeKey: turn.request.runtimeKey,
        ...(outcome.sessionId ? { sessionId: outcome.sessionId } : {}),
        startedAt: turn.startedAt,
        toolCalls: outcome.toolCalls.map((toolCall) =>
          toPersistedToolCall(toolCall, turn.cleanToolText),
        ),
        turnId: turn.request.turnId,
        ...(outcome.usage ? { usage: outcome.usage } : {}),
        userMessage: turn.request.prompt,
      });
      turn.hold?.stop();
    } catch (error) {
      void turn.hold?.release();
      this.options.log?.(
        'error',
        `cli agent stopped turn could not be saved thread=${turn.threadId}: ${
          error instanceof Error ? redactSecrets(error.message) : 'failed'
        }`,
      );
    }
  }
}
