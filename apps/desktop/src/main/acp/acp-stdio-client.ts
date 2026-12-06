import type { ChildProcess } from 'node:child_process';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import { GENFEED_MCP_SERVER_NAME } from '../cli-agent-runtime.constants';
import {
  ACP_PROTOCOL_VERSION,
  type AcpInitializeResult,
  type AcpJsonRpcError,
  type AcpJsonRpcNotification,
  type AcpJsonRpcRequest,
  type AcpJsonRpcResponse,
  type AcpPermissionOption,
  type AcpRequestPermissionParams,
  type AcpRequestPermissionResult,
  type AcpSessionLoadOrResumeParams,
  type AcpSessionNewParams,
  type AcpSessionNewResult,
  type AcpSessionPromptParams,
  type AcpSessionPromptResult,
  type AcpSessionSetConfigOptionParams,
  type AcpSessionSetModelParams,
  type AcpSessionUpdateParams,
} from './acp-protocol.types';

const STDERR_TAIL_BYTES = 4_096;
const DEFAULT_RPC_TIMEOUT_MS = 60_000;
const GENFEED_MCP_PREFIX = `mcp__${GENFEED_MCP_SERVER_NAME}__`;

export class AcpRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(error: AcpJsonRpcError) {
    super(error.message || `ACP RPC error ${String(error.code)}`);
    this.name = 'AcpRpcError';
    this.code = error.code;
    this.data = error.data;
  }
}

export class AcpProcessError extends Error {
  readonly errnoCode?: string;

  constructor(message: string, errnoCode?: string) {
    super(message);
    this.name = 'AcpProcessError';
    this.errnoCode = errnoCode;
  }
}

function findOptionByKinds(
  options: readonly AcpPermissionOption[],
  kinds: readonly string[],
): AcpPermissionOption | undefined {
  for (const kind of kinds) {
    const match = options.find((option) => option.kind === kind);
    if (match) {
      return match;
    }
  }
  return undefined;
}

function isGenfeedMcpToolCall(
  toolCall: AcpRequestPermissionParams['toolCall'],
): boolean {
  if (!toolCall) {
    return false;
  }

  const normalizedTitle = (toolCall.title ?? '').trim().toLowerCase();
  const normalizedKind = (toolCall.kind ?? '').trim().toLowerCase();

  // Never auto-allow local shell execution or file writes outside Genfeed MCP.
  if (
    normalizedKind === 'execute' ||
    normalizedKind === 'edit' ||
    normalizedKind === 'delete' ||
    normalizedKind === 'move'
  ) {
    return false;
  }

  if (
    normalizedTitle.startsWith(GENFEED_MCP_PREFIX) ||
    normalizedTitle.startsWith(`${GENFEED_MCP_SERVER_NAME}:`) ||
    normalizedTitle.startsWith(`${GENFEED_MCP_SERVER_NAME}/`) ||
    normalizedTitle.startsWith(`${GENFEED_MCP_SERVER_NAME}.`) ||
    normalizedTitle.includes(` ${GENFEED_MCP_SERVER_NAME} `)
  ) {
    return true;
  }

  if (isRecord(toolCall.rawInput)) {
    const serverName =
      typeof toolCall.rawInput.serverName === 'string'
        ? toolCall.rawInput.serverName
        : typeof toolCall.rawInput.server === 'string'
          ? toolCall.rawInput.server
          : '';
    if (serverName.toLowerCase() === GENFEED_MCP_SERVER_NAME) {
      return true;
    }
  }

  return false;
}

/**
 * Genfeed local agents run without local filesystem or shell access: only
 * calls targeting the configured `genfeed` MCP server are auto-approved.
 */
export function decideAcpPermission(
  params: AcpRequestPermissionParams,
): AcpRequestPermissionResult {
  const options = Array.isArray(params.options) ? params.options : [];

  if (isGenfeedMcpToolCall(params.toolCall)) {
    const allowOption = findOptionByKinds(options, [
      'allow_once',
      'allow_always',
    ]);
    if (allowOption) {
      return {
        outcome: { optionId: allowOption.optionId, outcome: 'selected' },
      };
    }
  }

  const rejectOption = findOptionByKinds(options, [
    'reject_once',
    'reject_always',
  ]);
  if (rejectOption) {
    return {
      outcome: { optionId: rejectOption.optionId, outcome: 'selected' },
    };
  }

  return { outcome: { outcome: 'cancelled' } };
}

interface PendingRpcCall {
  reject: (error: Error) => void;
  resolve: (value: unknown) => void;
  timer: NodeJS.Timeout | null;
}

export interface AcpStdioClientOptions {
  child: ChildProcess;
  clientVersion?: string;
  onActivity?: () => void;
  onPermissionRequest?: (
    params: AcpRequestPermissionParams,
  ) => AcpRequestPermissionResult | Promise<AcpRequestPermissionResult>;
  onSessionUpdate?: (params: AcpSessionUpdateParams) => void;
}

export class AcpStdioClient {
  private readonly child: ChildProcess;
  private readonly clientVersion: string;
  private readonly pending = new Map<number, PendingRpcCall>();
  private nextRequestId = 1;
  private stdoutBuffer = '';
  private stderrTail = '';
  private closedError: Error | null = null;
  private isDisposed = false;
  private onActivity?: () => void;
  private onPermissionRequest?: (
    params: AcpRequestPermissionParams,
  ) => AcpRequestPermissionResult | Promise<AcpRequestPermissionResult>;
  private onSessionUpdate?: (params: AcpSessionUpdateParams) => void;

  constructor(options: AcpStdioClientOptions) {
    this.child = options.child;
    this.clientVersion = options.clientVersion ?? '1.0.0';
    this.onActivity = options.onActivity;
    this.onPermissionRequest = options.onPermissionRequest;
    this.onSessionUpdate = options.onSessionUpdate;

    this.child.stdout?.setEncoding('utf8');
    this.child.stdout?.on('data', (chunk: string) => {
      this.onActivity?.();
      this.handleStdoutChunk(chunk);
    });

    this.child.stderr?.setEncoding('utf8');
    this.child.stderr?.on('data', (chunk: string) => {
      this.stderrTail = `${this.stderrTail}${chunk}`.slice(-STDERR_TAIL_BYTES);
      this.onActivity?.();
    });

    this.child.stdin?.on('error', () => {
      // EPIPE when the ACP process exits early; `close` / `error` reports why.
    });

    this.child.on('error', (error: NodeJS.ErrnoException) => {
      this.rejectAllPending(new AcpProcessError(error.message, error.code));
    });

    this.child.on('close', (exitCode) => {
      const detail =
        this.stderrTail.trim() ||
        (exitCode !== null
          ? `ACP process exited with code ${String(exitCode)}`
          : 'ACP process closed unexpectedly');
      this.rejectAllPending(new AcpProcessError(detail));
    });
  }

  isAlive(): boolean {
    return (
      !this.isDisposed &&
      this.closedError === null &&
      this.child.exitCode === null &&
      this.child.signalCode === null
    );
  }

  setTurnHandlers(handlers: {
    onActivity?: () => void;
    onPermissionRequest?: (
      params: AcpRequestPermissionParams,
    ) => AcpRequestPermissionResult | Promise<AcpRequestPermissionResult>;
    onSessionUpdate?: (params: AcpSessionUpdateParams) => void;
  }): void {
    this.onActivity = handlers.onActivity;
    this.onPermissionRequest = handlers.onPermissionRequest;
    this.onSessionUpdate = handlers.onSessionUpdate;
  }

  getStderrTail(): string {
    return this.stderrTail;
  }

  clearStderrTail(): void {
    this.stderrTail = '';
  }

  async initialize(
    timeoutMs: number = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<AcpInitializeResult> {
    const result = await this.request<AcpInitializeResult>(
      'initialize',
      {
        clientCapabilities: {},
        clientInfo: {
          name: 'genfeed-desktop',
          version: this.clientVersion,
        },
        protocolVersion: ACP_PROTOCOL_VERSION,
      },
      timeoutMs,
    );

    return result;
  }

  async createSession(
    params: AcpSessionNewParams,
    timeoutMs: number = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<AcpSessionNewResult> {
    return this.request<AcpSessionNewResult>('session/new', params, timeoutMs);
  }

  async resumeSession(
    params: AcpSessionLoadOrResumeParams,
    timeoutMs: number = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<AcpSessionNewResult> {
    const result = await this.request<Partial<AcpSessionNewResult> | null>(
      'session/resume',
      params,
      timeoutMs,
    );
    return {
      models: result?.models,
      sessionId: result?.sessionId ?? params.sessionId,
    };
  }

  async loadSession(
    params: AcpSessionLoadOrResumeParams,
    timeoutMs: number = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<AcpSessionNewResult> {
    const result = await this.request<Partial<AcpSessionNewResult> | null>(
      'session/load',
      params,
      timeoutMs,
    );
    return {
      models: result?.models,
      sessionId: result?.sessionId ?? params.sessionId,
    };
  }

  async setSessionModel(
    params: AcpSessionSetModelParams,
    timeoutMs: number = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<void> {
    await this.request('session/set_model', params, timeoutMs);
  }

  async setConfigOption(
    params: AcpSessionSetConfigOptionParams,
    timeoutMs: number = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<void> {
    await this.request('session/set_config_option', params, timeoutMs);
  }

  async prompt(
    params: AcpSessionPromptParams,
    timeoutMs?: number,
  ): Promise<AcpSessionPromptResult> {
    return this.request<AcpSessionPromptResult>(
      'session/prompt',
      params,
      timeoutMs,
    );
  }

  cancelSession(sessionId: string): void {
    this.notify('session/cancel', { sessionId });
  }

  request<TResult>(
    method: string,
    params?: unknown,
    timeoutMs?: number,
  ): Promise<TResult> {
    if (this.closedError) {
      return Promise.reject(this.closedError);
    }

    if (this.isDisposed) {
      return Promise.reject(new AcpProcessError('ACP client is closed.'));
    }

    const id = this.nextRequestId;
    this.nextRequestId += 1;

    const payload: AcpJsonRpcRequest = {
      id,
      jsonrpc: '2.0',
      method,
      ...(params !== undefined ? { params } : {}),
    };

    return new Promise<TResult>((resolve, reject) => {
      const timer =
        typeof timeoutMs === 'number' && timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(
                new AcpProcessError(`ACP request \`${method}\` timed out.`),
              );
            }, timeoutMs)
          : null;

      this.pending.set(id, {
        reject,
        resolve: (value) => resolve(value as TResult),
        timer,
      });

      this.writeMessage(payload);
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.closedError || this.isDisposed) {
      return;
    }

    const payload: AcpJsonRpcNotification = {
      jsonrpc: '2.0',
      method,
      ...(params !== undefined ? { params } : {}),
    };

    this.writeMessage(payload);
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.rejectAllPending(new AcpProcessError('ACP client disposed.'));
    try {
      this.child.stdin?.end();
    } catch {
      // Ignore already-closed stdin.
    }
  }

  private writeMessage(
    message: AcpJsonRpcNotification | AcpJsonRpcRequest | AcpJsonRpcResponse,
  ): void {
    if (!this.child.stdin || this.child.stdin.destroyed) {
      return;
    }
    try {
      this.child.stdin.write(`${JSON.stringify(message)}\n`);
    } catch {
      // Process close handler will reject any pending RPCs.
    }
  }

  private handleStdoutChunk(chunk: string): void {
    const buffer = this.stdoutBuffer + chunk;
    let cursor = 0;
    let newlineIndex = buffer.indexOf('\n', cursor);

    while (newlineIndex !== -1) {
      const line = buffer.slice(cursor, newlineIndex).trim();
      cursor = newlineIndex + 1;
      if (line) {
        this.handleLine(line);
      }
      newlineIndex = buffer.indexOf('\n', cursor);
    }

    this.stdoutBuffer = cursor === 0 ? buffer : buffer.slice(cursor);
  }

  private handleLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      // Ignore non-JSON diagnostic lines emitted to stdout by noisy wrappers.
      return;
    }

    if (!isRecord(parsed)) {
      return;
    }

    const hasId =
      typeof parsed.id === 'number' || typeof parsed.id === 'string';
    const hasMethod = typeof parsed.method === 'string';

    // Response to one of our outgoing requests
    if (hasId && !hasMethod) {
      const numericId =
        typeof parsed.id === 'number' ? parsed.id : Number(parsed.id);
      const pending = this.pending.get(numericId);
      if (!pending) {
        return;
      }

      this.pending.delete(numericId);
      if (pending.timer) {
        clearTimeout(pending.timer);
      }

      if (isRecord(parsed.error)) {
        pending.reject(
          new AcpRpcError({
            code:
              typeof parsed.error.code === 'number' ? parsed.error.code : -1,
            data: parsed.error.data,
            message:
              typeof parsed.error.message === 'string'
                ? parsed.error.message
                : 'ACP request failed.',
          }),
        );
        return;
      }

      pending.resolve(parsed.result);
      return;
    }

    // Incoming request from the ACP agent (e.g. session/request_permission)
    if (hasId && hasMethod) {
      void this.handleIncomingRequest(
        parsed.id as number | string,
        parsed.method as string,
        parsed.params,
      );
      return;
    }

    // Incoming notification (e.g. session/update)
    if (hasMethod && parsed.method === 'session/update') {
      const params = isRecord(parsed.params)
        ? (parsed.params as AcpSessionUpdateParams)
        : {};
      this.onSessionUpdate?.(params);
    }
  }

  private async handleIncomingRequest(
    id: number | string,
    method: string,
    params: unknown,
  ): Promise<void> {
    if (method === 'session/request_permission') {
      const permissionParams = isRecord(params)
        ? (params as AcpRequestPermissionParams)
        : {};
      const decisionHandler = this.onPermissionRequest ?? decideAcpPermission;

      try {
        const result = await decisionHandler(permissionParams);
        this.writeMessage({
          id,
          jsonrpc: '2.0',
          result,
        });
      } catch (error) {
        this.writeMessage({
          error: {
            code: -32000,
            message:
              error instanceof Error
                ? error.message
                : 'Permission decision failed.',
          },
          id,
          jsonrpc: '2.0',
        });
      }
      return;
    }

    this.writeMessage({
      error: {
        code: -32601,
        message: `Unsupported client RPC method: ${method}`,
      },
      id,
      jsonrpc: '2.0',
    });
  }

  private rejectAllPending(error: Error): void {
    if (!this.closedError) {
      this.closedError = error;
    }

    for (const [id, pending] of this.pending.entries()) {
      this.pending.delete(id);
      if (pending.timer) {
        clearTimeout(pending.timer);
      }
      pending.reject(this.closedError);
    }
  }
}
