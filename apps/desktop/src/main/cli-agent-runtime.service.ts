import {
  type ChildProcess,
  type SpawnOptions,
  spawn,
} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  AGENT_EXTERNAL_RUNTIME_THREAD_SOURCE,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  DesktopCliAgentErrorCode,
  DesktopCliAgentEvent,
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
  buildClaudeCliArgs,
  buildCodexCliArgs,
  type ClaudeMcpConfigFile,
  removeStaleClaudeMcpConfigs,
  writeClaudeMcpConfig,
} from './cli-agent-args.util';
import { buildCliAgentLaunchEnvironment } from './cli-agent-launch-environment.util';
import {
  buildDesktopCliAgentPageContextPrompt,
  parseDesktopCliAgentPageContext,
} from './cli-agent-page-context.util';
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
import {
  type CliAgentParsedResult,
  type CliAgentStreamParser,
  createCliAgentStreamParser,
} from './cli-agent-stream-parser';
import {
  buildWorkspaceAgentPromptRule,
  buildWorkspaceAgentSettings,
  isWorkspaceAgentPlatformSupported,
  resolveWorkspaceAgentFolder,
  WorkspaceAgentError,
} from './workspace-agent.util';

const GENFEED_KEY_PATTERN = /\bgf_[A-Za-z0-9._-]+/g;
const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const WHITESPACE_RUNS_PATTERN = /\s+/g;

const TURN_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const ENTITY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const STDERR_TAIL_BYTES = 4_096;
/**
 * What Claude Code and Codex print when the requested model is not one the
 * signed-in plan can run (unknown name, or no access to it).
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

export interface DesktopCliAgentRuntimeServiceOptions {
  cloud: DesktopCliAgentCloudClient;
  /**
   * Native confirmation for a project folder (first use, remembered after).
   * Without it a workspace session cannot start.
   */
  confirmWorkspaceFolder?: (folder: string) => Promise<boolean>;
  /** Overrides the home directory and platform (tests). */
  homeDir?: string;
  platform?: NodeJS.Platform;
  /** Directories a project folder may never be or contain. */
  protectedDirs?: readonly string[];
  getMcpEndpoint: () => string;
  getSessionToken: () => string | null;
  idleTimeoutMs?: number;
  killProcessTree?: (child: ChildProcess) => void;
  log?: (level: 'error' | 'info', message: string) => void;
  maxConcurrentTurns?: number;
  now?: () => Date;
  spawnProcess?: DesktopCliAgentSpawn;
  turnTimeoutMs?: number;
  /** How long the last read of the kept cards may hold up saving the reply. */
  cardsFinalReadBudgetMs?: number;
  /** Private directory under the Electron userData dir. */
  workDir: string;
}

type TurnStopReason = 'cancelled' | 'timeout';

/** A turn still loading or creating its Genfeed thread (no process yet). */
interface PendingCliTurn {
  isCancelled: boolean;
}

interface ActiveCliTurn {
  /** Reads of the kept cards run one after another, so the list only grows. */
  cardsRead: Promise<void>;
  /** A read is queued behind the running one: it will see everything kept so far. */
  isCardsReadQueued: boolean;
  /** The last read of the kept cards succeeded. */
  isCardsReadOk: boolean;
  /** Cards the renderer already has. */
  cardsSent: number;
  child: ChildProcess;
  emit: (event: DesktopCliAgentEvent) => void;
  idleTimer: NodeJS.Timeout | null;
  isFinished: boolean;
  mcpConfig: ClaudeMcpConfigFile | null;
  model?: string;
  parser: CliAgentStreamParser;
  request: IDesktopCliAgentTurnRequest;
  result: CliAgentParsedResult | null;
  runtime: DesktopCliAgentRuntimeDefinition;
  startedAt: string;
  stderrTail: string;
  stdoutBuffer: string;
  stopReason: TurnStopReason | null;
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

  const model = typeof value.model === 'string' ? value.model.trim() : '';
  if (model && !DESKTOP_CLI_AGENT_MODEL_PATTERN.test(model)) {
    throw new DesktopCliAgentRequestError('Invalid model name.');
  }

  const pageContext = parseDesktopCliAgentPageContext(value.pageContext);

  return {
    brandId: readOptionalEntityId(value.brandId, 'brand id'),
    ...(model ? { model } : {}),
    ...(pageContext ? { pageContext } : {}),
    prompt,
    runtimeKey: value.runtimeKey,
    threadId: readOptionalEntityId(value.threadId, 'thread id'),
    turnId: value.turnId,
    ...(typeof value.workspaceFolder === 'string' &&
    value.workspaceFolder.trim()
      ? { workspaceFolder: value.workspaceFolder }
      : {}),
  };
}

/** Maps a raw CLI failure to an actionable message. */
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
 * Runs Genfeed agent turns on the user's own Claude Code / Codex CLI.
 * Genfeed stays the system of record: the CLI reaches brand context and
 * actions through the Genfeed MCP server with the desktop `gf_` key, and
 * each finished turn is appended to the Genfeed thread (no credit billing).
 * Works in cloud and local mode; it never depends on the PGlite runtime.
 */
export class DesktopCliAgentRuntimeService {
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

      const resumeSessionId =
        thread.externalRuntime?.runtimeKey === request.runtimeKey
          ? thread.externalRuntime.sessionId
          : null;

      await this.launch({
        emit: (event) =>
          emit({ event, threadId: thread.id, turnId: request.turnId }),
        isCancelled: () => pending.isCancelled,
        request,
        resumeSessionId,
        runtime,
        systemPrompt: buildDesktopCliAgentSystemPrompt({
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
        }),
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

    turn.stopReason ??= 'cancelled';
    this.killProcessTree(turn.child);
  }

  cancelAll(): void {
    for (const turnId of [...this.pendingTurns.keys(), ...this.turns.keys()]) {
      this.cancelTurn(turnId);
    }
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
    const { args, mcpConfig, stdinText } = await this.buildLaunchInput({
      environment,
      mcpEndpoint,
      params,
    });

    if (params.isCancelled()) {
      await mcpConfig?.cleanup().catch(() => undefined);
      this.options.log?.(
        'info',
        `cli agent turn cancelled before launch runtime=${request.runtimeKey} thread=${params.threadId}`,
      );
      params.emit({ code: 'cancelled', message: 'Stopped.', type: 'error' });
      return;
    }

    let child: ChildProcess;
    try {
      child = this.spawnProcess(runtime.command, args, {
        cwd: params.workspaceFolder ?? this.workspaceDir,
        detached: process.platform !== 'win32',
        env: environment,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      await mcpConfig?.cleanup().catch(() => undefined);
      throw error;
    }

    const turn: ActiveCliTurn = {
      cardsRead: Promise.resolve(),
      cardsSent: 0,
      isCardsReadOk: true,
      isCardsReadQueued: false,
      child,
      emit: params.emit,
      idleTimer: null,
      isFinished: false,
      mcpConfig,
      parser: createCliAgentStreamParser(runtime.provider),
      request,
      result: null,
      runtime,
      startedAt: this.now().toISOString(),
      stderrTail: '',
      stdoutBuffer: '',
      stopReason: null,
      threadId: params.threadId,
      turnTimer: null,
    };
    this.turns.set(request.turnId, turn);
    this.options.log?.(
      'info',
      `cli agent turn started runtime=${request.runtimeKey} thread=${params.threadId} resume=${params.resumeSessionId ? 'yes' : 'no'}`,
    );

    turn.turnTimer = setTimeout(
      () => this.stopForTimeout(turn),
      this.turnTimeoutMs,
    );
    this.touchIdleTimer(turn);

    this.wireChildProcess(turn, stdinText);
  }

  /** The command line and the first message of one turn, per runtime. */
  private async buildLaunchInput(input: {
    environment: NodeJS.ProcessEnv;
    mcpEndpoint: string;
    params: {
      request: IDesktopCliAgentTurnRequest;
      resumeSessionId: string | null;
      runtime: DesktopCliAgentRuntimeDefinition;
      systemPrompt: string;
      threadId: string;
      token: string;
      workspaceFolder: string | null;
    };
  }): Promise<{
    args: string[];
    mcpConfig: ClaudeMcpConfigFile | null;
    stdinText: string;
  }> {
    const { environment, mcpEndpoint, params } = input;
    const { request, runtime } = params;
    // The page is read per turn, so a resumed session still sees the page the
    // user is on now, not the one it started on.
    const pageContextPrompt = buildDesktopCliAgentPageContextPrompt(
      request.pageContext,
    );

    if (runtime.provider === 'claude') {
      const mcpConfig = await writeClaudeMcpConfig({
        directory: this.mcpConfigDir,
        localTurn: { threadId: params.threadId, turnId: request.turnId },
        mcpEndpoint,
        token: params.token,
        turnId: request.turnId,
      });
      const args = buildClaudeCliArgs({
        mcpConfigPath: mcpConfig.path,
        model: request.model,
        resumeSessionId: params.resumeSessionId,
        systemPrompt: pageContextPrompt
          ? `${params.systemPrompt}\n\n${pageContextPrompt}`
          : params.systemPrompt,
        ...(params.workspaceFolder
          ? {
              workspaceSettings: buildWorkspaceAgentSettings({
                folder: params.workspaceFolder,
                homeDir: this.options.homeDir,
              }),
            }
          : {}),
      });
      return { args, mcpConfig, stdinText: request.prompt };
    }

    environment[GENFEED_MCP_TOKEN_ENV_VAR] = params.token;
    const args = buildCodexCliArgs({
      localTurn: { threadId: params.threadId, turnId: request.turnId },
      mcpEndpoint,
      model: request.model,
      resumeSessionId: params.resumeSessionId,
    });
    // Codex has no append-system-prompt flag; the instructions open the
    // session and persist across `codex exec resume`. The page block is
    // per turn, so it leads every message instead.
    const instructions = params.resumeSessionId
      ? pageContextPrompt
      : [params.systemPrompt, pageContextPrompt].filter(Boolean).join('\n\n');
    return {
      args,
      mcpConfig: null,
      stdinText: instructions
        ? `${instructions}\n\n---\n\n${request.prompt}`
        : request.prompt,
    };
  }

  private wireChildProcess(turn: ActiveCliTurn, stdinText: string): void {
    const { child, runtime } = turn;
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => this.handleStdout(turn, chunk));
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      turn.stderrTail = `${turn.stderrTail}${chunk}`.slice(-STDERR_TAIL_BYTES);
      this.touchIdleTimer(turn);
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        void this.finish(turn, {
          code: 'binary-not-found',
          message: `${runtime.label} (\`${runtime.command}\`) was not found on this computer. Install it with \`${runtime.installCommand}\`, sign in with \`${runtime.loginCommand}\`, then restart Genfeed Desktop.`,
        });
        return;
      }

      void this.finish(turn, {
        code: 'process-failed',
        message: `${runtime.label} could not start: ${redactSecrets(error.message)}`,
      });
    });
    child.on('close', () => {
      if (turn.stdoutBuffer.trim()) {
        this.handleLine(turn, turn.stdoutBuffer);
        turn.stdoutBuffer = '';
      }
      void this.finish(turn, null);
    });

    child.stdin?.on('error', () => {
      // EPIPE when the CLI exits before reading stdin; `close` reports why.
    });
    child.stdin?.end(stdinText);
  }

  private touchIdleTimer(turn: ActiveCliTurn): void {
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
    turn.stopReason ??= 'timeout';
    this.killProcessTree(turn.child);
  }

  private handleStdout(turn: ActiveCliTurn, chunk: string): void {
    this.touchIdleTimer(turn);
    const buffer = turn.stdoutBuffer + chunk;
    let cursor = 0;
    let newlineIndex = buffer.indexOf('\n', cursor);

    while (newlineIndex !== -1) {
      const line = buffer.slice(cursor, newlineIndex);
      cursor = newlineIndex + 1;
      this.handleLine(turn, line);
      newlineIndex = buffer.indexOf('\n', cursor);
    }

    turn.stdoutBuffer = cursor === 0 ? buffer : buffer.slice(cursor);
  }

  private handleLine(turn: ActiveCliTurn, line: string): void {
    if (turn.isFinished) {
      return;
    }

    for (const event of turn.parser.parseLine(line)) {
      if (event.type === 'result') {
        turn.result = event.result;
        continue;
      }

      if (event.type === 'session' && event.model) {
        turn.model = event.model;
      }

      turn.emit(event);

      // The server ran the tool and kept its cards before the CLI saw the
      // result, so the read finds them.
      if (event.type === 'tool-call-finished') {
        this.queueCardsRead(turn);
      }
    }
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
    failure: { code: DesktopCliAgentErrorCode; message: string } | null,
  ): Promise<void> {
    if (turn.isFinished) {
      return;
    }

    turn.isFinished = true;
    if (turn.turnTimer) clearTimeout(turn.turnTimer);
    if (turn.idleTimer) clearTimeout(turn.idleTimer);
    this.turns.delete(turn.request.turnId);

    try {
      await turn.mcpConfig?.cleanup();
    } catch {
      this.options.log?.('error', 'cli agent MCP config cleanup failed');
    }

    const error = this.resolveFailure(turn, failure);
    const result = turn.result;
    if (error || !result) {
      const reported = error ?? {
        code: 'process-failed' as const,
        message: `${turn.runtime.label} exited without a result.`,
      };
      this.options.log?.(
        'error',
        `cli agent turn failed runtime=${turn.request.runtimeKey} code=${reported.code}`,
      );
      turn.emit({ ...reported, type: 'error' });
      return;
    }

    const toolCalls = turn.parser.getToolCalls();
    const sessionId = result.sessionId ?? turn.parser.getSessionId();
    const text = result.text || turn.parser.getText();
    let isPersisted = true;
    let persistError: string | undefined;

    // Saving the reply takes the kept cards with it, so read them one last
    // time before.
    await this.readFinalCards(turn);

    try {
      await this.options.cloud.appendExternalAgentTurn(turn.threadId, {
        assistantMessage: text,
        completedAt: this.now().toISOString(),
        ...(turn.model ? { model: turn.model } : {}),
        runtimeKey: turn.request.runtimeKey,
        ...(sessionId ? { sessionId } : {}),
        startedAt: turn.startedAt,
        toolCalls: toolCalls.map(toPersistedToolCall),
        turnId: turn.request.turnId,
        ...(result.usage ? { usage: result.usage } : {}),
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

    turn.emit({
      isPersisted,
      ...(persistError ? { persistError } : {}),
      sessionId,
      text,
      toolCalls,
      type: 'completed',
      ...(result.usage ? { usage: result.usage } : {}),
    });
  }

  private resolveFailure(
    turn: ActiveCliTurn,
    failure: { code: DesktopCliAgentErrorCode; message: string } | null,
  ): { code: DesktopCliAgentErrorCode; message: string } | null {
    if (turn.stopReason === 'cancelled') {
      return { code: 'cancelled', message: 'Stopped.' };
    }

    if (turn.stopReason === 'timeout') {
      return {
        code: 'timeout',
        message: `${turn.runtime.label} did not finish in time and was stopped.`,
      };
    }

    if (failure) {
      return failure;
    }

    if (turn.result && !turn.result.isError) {
      return null;
    }

    const rawMessage =
      turn.result?.errorMessage ??
      turn.parser.getLastError() ??
      turn.stderrTail ??
      '';
    const exitCode = turn.child.exitCode;
    return classifyDesktopCliAgentFailure(
      turn.runtime,
      redactSecrets(
        rawMessage.trim() ||
          (exitCode !== null
            ? `exited with code ${String(exitCode)}`
            : 'exited without a result'),
      ),
      turn.request.model,
    );
  }
}
