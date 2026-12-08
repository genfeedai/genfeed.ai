import crypto from 'node:crypto';
import http, {
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import {
  AGENT_LOCAL_TURN_THREAD_HEADER,
  AGENT_LOCAL_TURN_TURN_HEADER,
  type AgentExternalRuntimeKey,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  DesktopCreativeDecisionStatus,
  DesktopLocalDelegationStatus,
  DesktopRemoteSessionScope,
  IDesktopCliAgentMcpOutput,
  IDesktopContentSpecialistDefinition,
  IDesktopCreativeDecisionAnswerRequest,
  IDesktopCreativeDecisionItem,
  IDesktopLocalDelegateTaskRequest,
  IDesktopLocalDelegationRecord,
  IDesktopLocalThreadForkRecord,
  IDesktopLocalThreadForkRequest,
  IDesktopLocalThreadLineage,
  IDesktopRemotePairingResult,
  IDesktopRemoteSessionRecord,
  IDesktopStudioStatus,
} from '@genfeedai/contracts/desktop';
import {
  isContentSpecialistRole,
  listContentSpecialists,
} from './content-specialist-roster';
import {
  type EphemeralOutputChunk,
  EphemeralOutputHub,
} from './ephemeral-output-hub';
import {
  type CreateCreativeDecisionInput,
  type ListLocalRunsOptions,
  type LocalRunEventRecord,
  type LocalRunRecord,
  type LocalRunStatus,
  LocalRunStore,
  type RecordRunFinishInput,
  type RecordRunStartInput,
} from './local-run-store';
import {
  McpGatewayRegistry,
  type McpGatewayTurnBindingInput,
  type McpGatewayTurnHandle,
  timingSafeTokenEqual,
} from './mcp-gateway.registry';
import {
  extractMcpOutputsFromHttpResponse,
  indexMcpToolCallRequests,
} from './mcp-output-extractor';
import {
  type LocalProviderSwitchPlan,
  planProviderSwitch,
} from './provider-capabilities';
import {
  type RemoteExchangeResult,
  RemoteSessionAuthManager,
} from './remote-session-auth';
import { handleStudioMcpJsonRpc } from './studio-mcp-router';

export const GENFEED_MCP_GATEWAY_PATH = '/mcp/up/genfeed';
export const GENFEED_STUDIO_MCP_PATH = '/mcp/studio';

const LOOPBACK_HOST = '127.0.0.1';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 120_000;
const MAX_REQUEST_BODY_BYTES = 10 * 1024 * 1024;
const RUN_EVENTS_PATH_PATTERN = /^\/v1\/runs\/([^/]+)\/events$/;
const SINGLE_RUN_PATH_PATTERN = /^\/v1\/runs\/([^/]+)$/;
const THREAD_FORK_PATH_PATTERN = /^\/v1\/threads\/([^/]+)\/fork$/;
const THREAD_LINEAGE_PATH_PATTERN = /^\/v1\/threads\/([^/]+)\/lineage$/;
const DELEGATION_CANCEL_PATH_PATTERN =
  /^\/v1\/studio\/delegations\/([^/]+)\/cancel$/;
const DECISION_ANSWER_PATH_PATTERN =
  /^\/v1\/studio\/decisions\/([^/]+)\/answer$/;
const DECISION_WITHDRAW_PATH_PATTERN =
  /^\/v1\/studio\/decisions\/([^/]+)\/withdraw$/;
const STREAM_PATH_PATTERN = /^\/v1\/streams\/([^/]+)$/;
const REMOTE_SESSION_PATH_PATTERN = /^\/v1\/remote\/sessions\/([^/]+)$/;

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'content-type',
  'last-event-id',
  'mcp-protocol-version',
  'mcp-session-id',
] as const;
const FORWARDED_RESPONSE_HEADERS = [
  'cache-control',
  'content-type',
  'mcp-session-id',
] as const;

export type LocalControlPlaneFetch = (
  input: string,
  init: {
    body?: string;
    headers: Record<string, string>;
    method: string;
    signal: AbortSignal;
  },
) => Promise<{
  headers: { get(name: string): string | null };
  status: number;
  text(): Promise<string>;
}>;

export interface LocalControlPlaneServerOptions {
  /** SQLite file path, or `:memory:` for ephemeral/test runs. */
  databasePath: string;
  fetchImpl?: LocalControlPlaneFetch;
  log?: (level: 'error' | 'info', message: string) => void;
  now?: () => Date;
  /** Preferred loopback port; `0` lets the OS pick an ephemeral free port. */
  port?: number;
  upstreamTimeoutMs?: number;
}

export interface LocalControlPlaneServerAddress {
  readonly baseUrl: string;
  readonly controlToken: string;
  readonly mcpGatewayUrl: string;
  readonly port: number;
  readonly studioMcpUrl: string;
}

function readBearerToken(request: IncomingMessage): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') {
    return null;
  }
  const trimmed = header.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) {
    return null;
  }
  const token = trimmed.slice(7).trim();
  return token.length > 0 ? token : null;
}

function isAllowedUpstreamUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function writeJson(
  response: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>,
): void {
  const serialized = JSON.stringify(body);
  response.writeHead(statusCode, {
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(serialized),
    'content-type': 'application/json; charset=utf-8',
  });
  response.end(serialized);
}

function readRequestBody(request: IncomingMessage): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    request.on('data', (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.length;
      if (totalBytes > MAX_REQUEST_BODY_BYTES) {
        reject(new Error('Request payload exceeds maximum size.'));
        request.destroy();
        return;
      }
      chunks.push(buffer);
    });

    request.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    request.on('error', reject);
  });
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isLocalRunStatus(value: string | null): value is LocalRunStatus {
  return (
    value === 'running' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'cancelled'
  );
}

function isDecisionStatus(
  value: string | null,
): value is DesktopCreativeDecisionStatus {
  return value === 'pending' || value === 'answered' || value === 'withdrawn';
}

function parseRemoteScopes(raw: unknown): DesktopRemoteSessionScope[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const scopes: DesktopRemoteSessionScope[] = [];
  for (const item of raw) {
    if (
      item === 'studio:read' ||
      item === 'studio:decide' ||
      item === 'studio:operate'
    ) {
      scopes.push(item);
    }
  }
  return scopes;
}

/**
 * Standalone loopback control-plane server for Genfeed Desktop and localhost
 * mode. Owns the SQLite WAL run/delegation/decision store, the last-hop
 * Genfeed MCP Gateway (`/mcp/up/genfeed`), the thread-scoped local studio MCP
 * server (`/mcp/studio`), the ephemeral tool output stream hub, and scoped
 * remote companion session authentication.
 */
export class LocalControlPlaneServer {
  private readonly controlToken =
    `gfc_${crypto.randomBytes(24).toString('base64url')}`;
  private readonly fetchImpl: LocalControlPlaneFetch;
  private readonly gateway: McpGatewayRegistry;
  private readonly outputHub: EphemeralOutputHub;
  private readonly remoteAuth: RemoteSessionAuthManager;
  private readonly stateListeners = new Set<() => void>();
  private readonly store: LocalRunStore;
  private readonly upstreamTimeoutMs: number;
  private address: LocalControlPlaneServerAddress | null = null;
  private server: Server | null = null;

  constructor(private readonly options: LocalControlPlaneServerOptions) {
    this.store = new LocalRunStore(options.databasePath, {
      now: options.now,
    });
    this.gateway = new McpGatewayRegistry({ now: options.now });
    this.outputHub = new EphemeralOutputHub({ now: options.now });
    this.remoteAuth = new RemoteSessionAuthManager({ now: options.now });
    this.fetchImpl =
      options.fetchImpl ??
      ((input, init) =>
        fetch(input, {
          ...(init.body !== undefined ? { body: init.body } : {}),
          headers: init.headers,
          method: init.method,
          signal: init.signal,
        }));
    this.upstreamTimeoutMs =
      options.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  }

  async start(): Promise<LocalControlPlaneServerAddress> {
    if (this.address) {
      return this.address;
    }

    const retiredCount = this.store.retireOrphanedRuns();
    if (retiredCount > 0) {
      this.options.log?.(
        'info',
        `local control plane retired ${String(retiredCount)} orphaned running turn(s) on startup`,
      );
    }

    const server = http.createServer((request, response) => {
      void this.handleRequest(request, response).catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : 'Unexpected server error.';
        this.options.log?.('error', `local control plane error: ${message}`);
        if (!response.headersSent) {
          writeJson(response, 500, { error: 'Internal local server error.' });
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.options.port ?? 0, LOOPBACK_HOST, () => {
        server.off('error', reject);
        resolve();
      });
    });

    const bound = server.address();
    if (!bound || typeof bound === 'string') {
      server.close();
      throw new Error(
        'Local control plane failed to bind a loopback TCP port.',
      );
    }

    const baseUrl = `http://${LOOPBACK_HOST}:${String(bound.port)}`;
    this.server = server;
    this.address = {
      baseUrl,
      controlToken: this.controlToken,
      mcpGatewayUrl: `${baseUrl}${GENFEED_MCP_GATEWAY_PATH}`,
      port: bound.port,
      studioMcpUrl: `${baseUrl}${GENFEED_STUDIO_MCP_PATH}`,
    };

    this.options.log?.('info', `local control plane listening on ${baseUrl}`);
    return this.address;
  }

  getAddress(): LocalControlPlaneServerAddress | null {
    return this.address;
  }

  getStatus(): IDesktopStudioStatus | null {
    if (!this.address) {
      return null;
    }
    return {
      activeTurns: this.gateway.activeCount(),
      baseUrl: this.address.baseUrl,
      mcpGatewayUrl: this.address.mcpGatewayUrl,
      pendingDecisions: this.store.countPendingDecisions(),
      port: this.address.port,
      studioMcpUrl: this.address.studioMcpUrl,
    };
  }

  onStateChanged(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private emitStateChanged(): void {
    for (const listener of this.stateListeners) {
      listener();
    }
  }

  /**
   * Mints an ephemeral loopback token for one local agent turn and returns the
   * loopback gateway URL and revocation callback.
   */
  bindTurn(input: McpGatewayTurnBindingInput): McpGatewayTurnHandle {
    if (!this.address) {
      throw new Error('Local control plane server has not been started.');
    }
    const binding = this.gateway.bindTurn(input);
    this.emitStateChanged();
    return {
      endpoint: this.address.mcpGatewayUrl,
      revoke: () => {
        if (this.gateway.revokeTurn(binding.turnId)) {
          this.emitStateChanged();
        }
      },
      turnToken: binding.turnToken,
    };
  }

  planThreadProviderSwitch(input: {
    targetModel?: string | null;
    targetRuntimeKey: AgentExternalRuntimeKey;
    threadId: string;
  }): LocalProviderSwitchPlan {
    const lineage = this.store.getThreadLineage(input.threadId);
    return planProviderSwitch({
      currentModel: lineage.activeModel,
      currentRuntimeKey: lineage.activeRuntimeKey,
      currentSessionId: lineage.activeSessionId,
      specialistRole: lineage.specialistRole,
      targetModel: input.targetModel ?? null,
      targetRuntimeKey: input.targetRuntimeKey,
      threadId: input.threadId,
    });
  }

  recordRunStart(input: RecordRunStartInput): LocalRunRecord {
    const record = this.store.recordRunStart(input);
    this.emitStateChanged();
    return record;
  }

  recordRunEvent(
    turnId: string,
    threadId: string,
    kind: string,
    payload: Record<string, unknown>,
  ): void {
    this.store.recordRunEvent(turnId, threadId, kind, payload);
  }

  recordRunOutputs(
    turnId: string,
    threadId: string,
    outputs: readonly IDesktopCliAgentMcpOutput[],
  ): IDesktopCliAgentMcpOutput[] {
    return this.store.recordRunOutputs(turnId, threadId, outputs);
  }

  recordRunFinish(input: RecordRunFinishInput): LocalRunRecord | null {
    const record = this.store.recordRunFinish(input);
    this.emitStateChanged();
    return record;
  }

  getRun(turnId: string): LocalRunRecord | null {
    return this.store.getRun(turnId);
  }

  listRuns(options?: ListLocalRunsOptions): LocalRunRecord[] {
    return this.store.listRuns(options);
  }

  listRunEvents(turnId: string, limit?: number): LocalRunEventRecord[] {
    return this.store.listRunEvents(turnId, limit);
  }

  listRunOutputs(turnId: string): IDesktopCliAgentMcpOutput[] {
    return this.store.listRunOutputs(turnId);
  }

  forkThread(
    input: IDesktopLocalThreadForkRequest,
  ): IDesktopLocalThreadForkRecord {
    const record = this.store.forkThread(input);
    this.emitStateChanged();
    return record;
  }

  getThreadLineage(threadId: string): IDesktopLocalThreadLineage {
    return this.store.getThreadLineage(threadId);
  }

  listSpecialists(): IDesktopContentSpecialistDefinition[] {
    return listContentSpecialists();
  }

  delegateTask(
    input: IDesktopLocalDelegateTaskRequest,
  ): IDesktopLocalDelegationRecord {
    const record = this.store.createDelegation(input);
    this.emitStateChanged();
    return record;
  }

  updateDelegationStatus(input: {
    status: DesktopLocalDelegationStatus;
    summary?: string | null;
    taskId: string;
  }): IDesktopLocalDelegationRecord | null {
    const record = this.store.updateDelegationStatus(input);
    if (record) {
      this.emitStateChanged();
    }
    return record;
  }

  cancelDelegation(taskId: string): IDesktopLocalDelegationRecord | null {
    return this.updateDelegationStatus({
      status: 'cancelled',
      summary: 'Cancelled by operator.',
      taskId,
    });
  }

  getDelegation(taskId: string): IDesktopLocalDelegationRecord | null {
    return this.store.getDelegation(taskId);
  }

  listDelegations(parentThreadId?: string): IDesktopLocalDelegationRecord[] {
    return this.store.listDelegations(parentThreadId);
  }

  createDecision(
    input: CreateCreativeDecisionInput,
  ): IDesktopCreativeDecisionItem {
    const item = this.store.createDecision(input);
    this.emitStateChanged();
    return item;
  }

  listDecisions(
    status?: DesktopCreativeDecisionStatus,
  ): IDesktopCreativeDecisionItem[] {
    return this.store.listDecisions(status);
  }

  answerDecision(
    input: IDesktopCreativeDecisionAnswerRequest,
  ): IDesktopCreativeDecisionItem | null {
    const item = this.store.answerDecision(input);
    if (item) {
      this.emitStateChanged();
    }
    return item;
  }

  withdrawDecision(
    decisionId: string,
    reason?: string,
  ): IDesktopCreativeDecisionItem | null {
    const item = this.store.withdrawDecision(decisionId, reason);
    if (item) {
      this.emitStateChanged();
    }
    return item;
  }

  appendEphemeralOutput(
    turnId: string,
    text: string,
    stream: 'stderr' | 'stdout' = 'stdout',
  ): EphemeralOutputChunk {
    return this.outputHub.append(turnId, text, stream);
  }

  getEphemeralOutput(turnId: string): EphemeralOutputChunk[] {
    return this.outputHub.getBuffered(turnId);
  }

  createRemotePairing(
    scopes: readonly DesktopRemoteSessionScope[],
  ): IDesktopRemotePairingResult {
    return this.remoteAuth.createPairing(scopes);
  }

  exchangeRemotePairing(
    code: string,
    label: string,
    requestedScopes?: readonly DesktopRemoteSessionScope[],
  ): RemoteExchangeResult | null {
    return this.remoteAuth.exchangePairing(code, label, requestedScopes);
  }

  listRemoteSessions(): IDesktopRemoteSessionRecord[] {
    return this.remoteAuth.listSessions();
  }

  revokeRemoteSession(sessionId: string): boolean {
    return this.remoteAuth.revokeSession(sessionId);
  }

  async stop(): Promise<void> {
    this.gateway.revokeAll();
    this.remoteAuth.revokeAll();
    this.outputHub.clearAll();
    this.stateListeners.clear();

    const activeServer = this.server;
    this.server = null;
    this.address = null;

    if (activeServer) {
      await new Promise<void>((resolve) => {
        activeServer.close(() => resolve());
      });
    }

    this.store.close();
  }

  private authorizeApiRequest(
    request: IncomingMessage,
    requiredScope: DesktopRemoteSessionScope,
    allowRemote = true,
  ): boolean {
    const token = readBearerToken(request);
    if (!token) {
      return false;
    }
    if (timingSafeTokenEqual(token, this.controlToken)) {
      return true;
    }
    if (!allowRemote) {
      return false;
    }
    return this.remoteAuth.authorize(token, requiredScope) !== null;
  }

  private async handleRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const method = (request.method ?? 'GET').toUpperCase();
    const parsedUrl = new URL(request.url ?? '/', `http://${LOOPBACK_HOST}`);
    const pathname = parsedUrl.pathname;

    if (method === 'GET' && pathname === '/health') {
      writeJson(response, 200, {
        activeTurns: this.gateway.activeCount(),
        ok: true,
        pendingDecisions: this.store.countPendingDecisions(),
        service: 'genfeed-local-control-plane',
      });
      return;
    }

    if (pathname === GENFEED_MCP_GATEWAY_PATH) {
      await this.handleMcpGatewayRequest(method, request, response);
      return;
    }

    if (pathname === GENFEED_STUDIO_MCP_PATH) {
      await this.handleStudioMcpRequest(method, request, response);
      return;
    }

    if (pathname.startsWith('/v1/runs')) {
      this.handleRunsInspectionRequest(method, parsedUrl, request, response);
      return;
    }

    if (pathname.startsWith('/v1/threads/')) {
      await this.handleThreadsRequest(method, pathname, request, response);
      return;
    }

    if (pathname.startsWith('/v1/studio/')) {
      await this.handleStudioApiRequest(method, parsedUrl, request, response);
      return;
    }

    if (pathname.startsWith('/v1/streams/')) {
      this.handleEphemeralStreamRequest(method, pathname, request, response);
      return;
    }

    if (pathname.startsWith('/v1/remote/')) {
      await this.handleRemoteAuthRequest(method, pathname, request, response);
      return;
    }

    writeJson(response, 404, { error: 'Not found.' });
  }

  private handleRunsInspectionRequest(
    method: string,
    parsedUrl: URL,
    request: IncomingMessage,
    response: ServerResponse,
  ): void {
    if (!this.authorizeApiRequest(request, 'studio:read')) {
      writeJson(response, 401, { error: 'Unauthorized.' });
      return;
    }

    if (method !== 'GET') {
      writeJson(response, 405, { error: 'Method not allowed.' });
      return;
    }

    const pathname = parsedUrl.pathname;
    if (pathname === '/v1/runs') {
      const threadId = parsedUrl.searchParams.get('threadId') ?? undefined;
      const statusParam = parsedUrl.searchParams.get('status');
      const limitParam = parsedUrl.searchParams.get('limit');
      const parsedLimit = limitParam
        ? Number.parseInt(limitParam, 10)
        : undefined;
      const runs = this.store.listRuns({
        ...(parsedLimit && Number.isFinite(parsedLimit)
          ? { limit: parsedLimit }
          : {}),
        ...(isLocalRunStatus(statusParam) ? { status: statusParam } : {}),
        ...(threadId ? { threadId } : {}),
      });
      writeJson(response, 200, { runs });
      return;
    }

    const eventsMatch = RUN_EVENTS_PATH_PATTERN.exec(pathname);
    if (eventsMatch?.[1]) {
      const turnId = decodeURIComponent(eventsMatch[1]);
      const run = this.store.getRun(turnId);
      if (!run) {
        writeJson(response, 404, { error: 'Run not found.' });
        return;
      }
      writeJson(response, 200, {
        events: this.store.listRunEvents(turnId),
        outputs: this.store.listRunOutputs(turnId),
        run,
      });
      return;
    }

    const singleMatch = SINGLE_RUN_PATH_PATTERN.exec(pathname);
    if (singleMatch?.[1]) {
      const turnId = decodeURIComponent(singleMatch[1]);
      const run = this.store.getRun(turnId);
      if (!run) {
        writeJson(response, 404, { error: 'Run not found.' });
        return;
      }
      writeJson(response, 200, {
        outputs: this.store.listRunOutputs(turnId),
        run,
      });
      return;
    }

    writeJson(response, 404, { error: 'Not found.' });
  }

  private async handleThreadsRequest(
    method: string,
    pathname: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const lineageMatch = THREAD_LINEAGE_PATH_PATTERN.exec(pathname);
    if (lineageMatch?.[1]) {
      if (!this.authorizeApiRequest(request, 'studio:read')) {
        writeJson(response, 401, { error: 'Unauthorized.' });
        return;
      }
      if (method !== 'GET') {
        writeJson(response, 405, { error: 'Method not allowed.' });
        return;
      }
      const threadId = decodeURIComponent(lineageMatch[1]);
      writeJson(response, 200, { lineage: this.getThreadLineage(threadId) });
      return;
    }

    const forkMatch = THREAD_FORK_PATH_PATTERN.exec(pathname);
    if (forkMatch?.[1]) {
      if (!this.authorizeApiRequest(request, 'studio:operate')) {
        writeJson(response, 401, { error: 'Unauthorized.' });
        return;
      }
      if (method !== 'POST') {
        writeJson(response, 405, { error: 'Method not allowed.' });
        return;
      }
      const parentThreadId = decodeURIComponent(forkMatch[1]);
      const body = parseJsonObject(await readRequestBody(request)) ?? {};
      const fork = this.forkThread({
        ...(typeof body.childThreadId === 'string'
          ? { childThreadId: body.childThreadId }
          : {}),
        parentThreadId,
        ...(typeof body.sourceTurnId === 'string'
          ? { sourceTurnId: body.sourceTurnId }
          : {}),
        ...(typeof body.title === 'string' ? { title: body.title } : {}),
      });
      writeJson(response, 201, { fork });
      return;
    }

    writeJson(response, 404, { error: 'Not found.' });
  }

  private async handleStudioApiRequest(
    method: string,
    parsedUrl: URL,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const pathname = parsedUrl.pathname;

    if (pathname === '/v1/studio/status' && method === 'GET') {
      if (!this.authorizeApiRequest(request, 'studio:read')) {
        writeJson(response, 401, { error: 'Unauthorized.' });
        return;
      }
      writeJson(response, 200, { status: this.getStatus() });
      return;
    }

    if (pathname === '/v1/studio/specialists' && method === 'GET') {
      if (!this.authorizeApiRequest(request, 'studio:read')) {
        writeJson(response, 401, { error: 'Unauthorized.' });
        return;
      }
      writeJson(response, 200, { specialists: this.listSpecialists() });
      return;
    }

    if (pathname === '/v1/studio/delegations') {
      if (method === 'GET') {
        if (!this.authorizeApiRequest(request, 'studio:read')) {
          writeJson(response, 401, { error: 'Unauthorized.' });
          return;
        }
        const parentThreadId =
          parsedUrl.searchParams.get('parentThreadId') ?? undefined;
        writeJson(response, 200, {
          delegations: this.listDelegations(parentThreadId),
        });
        return;
      }
      if (method === 'POST') {
        if (!this.authorizeApiRequest(request, 'studio:operate')) {
          writeJson(response, 401, { error: 'Unauthorized.' });
          return;
        }
        const body = parseJsonObject(await readRequestBody(request));
        if (
          !body ||
          !isContentSpecialistRole(body.role) ||
          typeof body.parentThreadId !== 'string' ||
          typeof body.title !== 'string' ||
          typeof body.brief !== 'string'
        ) {
          writeJson(response, 400, { error: 'Invalid delegation payload.' });
          return;
        }
        const delegation = this.delegateTask({
          brief: body.brief,
          ...(typeof body.childThreadId === 'string'
            ? { childThreadId: body.childThreadId }
            : {}),
          ...(typeof body.model === 'string' ? { model: body.model } : {}),
          parentThreadId: body.parentThreadId,
          role: body.role,
          ...(isAgentExternalRuntimeKey(body.runtimeKey)
            ? { runtimeKey: body.runtimeKey }
            : {}),
          title: body.title,
          ...(typeof body.workflowSlug === 'string'
            ? { workflowSlug: body.workflowSlug }
            : {}),
        });
        writeJson(response, 201, { delegation });
        return;
      }
      writeJson(response, 405, { error: 'Method not allowed.' });
      return;
    }

    const cancelMatch = DELEGATION_CANCEL_PATH_PATTERN.exec(pathname);
    if (cancelMatch?.[1] && method === 'POST') {
      if (!this.authorizeApiRequest(request, 'studio:operate')) {
        writeJson(response, 401, { error: 'Unauthorized.' });
        return;
      }
      const cancelled = this.cancelDelegation(
        decodeURIComponent(cancelMatch[1]),
      );
      if (!cancelled) {
        writeJson(response, 404, { error: 'Delegation not found.' });
        return;
      }
      writeJson(response, 200, { delegation: cancelled });
      return;
    }

    if (pathname === '/v1/studio/decisions' && method === 'GET') {
      if (!this.authorizeApiRequest(request, 'studio:read')) {
        writeJson(response, 401, { error: 'Unauthorized.' });
        return;
      }
      const statusParam = parsedUrl.searchParams.get('status');
      const decisions = this.listDecisions(
        isDecisionStatus(statusParam) ? statusParam : undefined,
      );
      writeJson(response, 200, { decisions });
      return;
    }

    const answerMatch = DECISION_ANSWER_PATH_PATTERN.exec(pathname);
    if (answerMatch?.[1] && method === 'POST') {
      if (!this.authorizeApiRequest(request, 'studio:decide')) {
        writeJson(response, 401, { error: 'Unauthorized.' });
        return;
      }
      const body = parseJsonObject(await readRequestBody(request));
      if (!body || typeof body.optionId !== 'string') {
        writeJson(response, 400, { error: '`optionId` is required.' });
        return;
      }
      try {
        const answered = this.answerDecision({
          decisionId: decodeURIComponent(answerMatch[1]),
          optionId: body.optionId,
          ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
        });
        if (!answered) {
          writeJson(response, 404, {
            error: 'Pending decision not found.',
          });
          return;
        }
        writeJson(response, 200, { decision: answered });
      } catch (error) {
        writeJson(response, 400, {
          error:
            error instanceof Error ? error.message : 'Invalid decision answer.',
        });
      }
      return;
    }

    const withdrawMatch = DECISION_WITHDRAW_PATH_PATTERN.exec(pathname);
    if (withdrawMatch?.[1] && method === 'POST') {
      if (!this.authorizeApiRequest(request, 'studio:decide')) {
        writeJson(response, 401, { error: 'Unauthorized.' });
        return;
      }
      const body = parseJsonObject(await readRequestBody(request)) ?? {};
      const withdrawn = this.withdrawDecision(
        decodeURIComponent(withdrawMatch[1]),
        typeof body.reason === 'string' ? body.reason : undefined,
      );
      if (!withdrawn) {
        writeJson(response, 404, { error: 'Pending decision not found.' });
        return;
      }
      writeJson(response, 200, { decision: withdrawn });
      return;
    }

    writeJson(response, 404, { error: 'Not found.' });
  }

  private handleEphemeralStreamRequest(
    method: string,
    pathname: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): void {
    if (!this.authorizeApiRequest(request, 'studio:read')) {
      writeJson(response, 401, { error: 'Unauthorized.' });
      return;
    }
    if (method !== 'GET') {
      writeJson(response, 405, { error: 'Method not allowed.' });
      return;
    }

    const match = STREAM_PATH_PATTERN.exec(pathname);
    if (!match?.[1]) {
      writeJson(response, 404, { error: 'Not found.' });
      return;
    }

    const turnId = decodeURIComponent(match[1]);
    const buffered = this.outputHub.getBuffered(turnId);
    const accept = (request.headers.accept ?? '').toLowerCase();

    if (!accept.includes('text/event-stream')) {
      writeJson(response, 200, { chunks: buffered, turnId });
      return;
    }

    response.writeHead(200, {
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'content-type': 'text/event-stream; charset=utf-8',
    });
    for (const chunk of buffered) {
      response.write(`data: ${JSON.stringify(chunk)}\n\n`);
    }
    const unsubscribe = this.outputHub.subscribe(turnId, (chunk) => {
      if (!response.writableEnded) {
        response.write(`data: ${JSON.stringify(chunk)}\n\n`);
      }
    });
    request.once('close', () => {
      unsubscribe();
      if (!response.writableEnded) {
        response.end();
      }
    });
  }

  private async handleRemoteAuthRequest(
    method: string,
    pathname: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    // One-time pairing code exchange is authenticated by the pairing code itself.
    if (pathname === '/v1/remote/exchange' && method === 'POST') {
      const body = parseJsonObject(await readRequestBody(request));
      if (!body || typeof body.code !== 'string') {
        writeJson(response, 400, { error: '`code` is required.' });
        return;
      }
      const label =
        typeof body.label === 'string' ? body.label : 'Companion device';
      const requestedScopes = Array.isArray(body.scopes)
        ? parseRemoteScopes(body.scopes)
        : undefined;
      const exchanged = this.exchangeRemotePairing(
        body.code,
        label,
        requestedScopes,
      );
      if (!exchanged) {
        writeJson(response, 401, {
          error: 'Invalid, expired, or already used pairing code.',
        });
        return;
      }
      writeJson(response, 200, {
        session: exchanged.session,
        token: exchanged.token,
      });
      return;
    }

    // Pairing creation and session management require local control-plane auth.
    if (!this.authorizeApiRequest(request, 'studio:operate', false)) {
      writeJson(response, 401, { error: 'Unauthorized.' });
      return;
    }

    if (pathname === '/v1/remote/pairings' && method === 'POST') {
      const body = parseJsonObject(await readRequestBody(request)) ?? {};
      const scopes = parseRemoteScopes(body.scopes);
      if (scopes.length === 0) {
        writeJson(response, 400, {
          error: 'At least one valid scope is required.',
        });
        return;
      }
      writeJson(response, 201, { pairing: this.createRemotePairing(scopes) });
      return;
    }

    if (pathname === '/v1/remote/sessions' && method === 'GET') {
      writeJson(response, 200, { sessions: this.listRemoteSessions() });
      return;
    }

    const sessionMatch = REMOTE_SESSION_PATH_PATTERN.exec(pathname);
    if (sessionMatch?.[1] && method === 'DELETE') {
      const revoked = this.revokeRemoteSession(
        decodeURIComponent(sessionMatch[1]),
      );
      if (!revoked) {
        writeJson(response, 404, { error: 'Remote session not found.' });
        return;
      }
      writeJson(response, 200, { revoked: true });
      return;
    }

    writeJson(response, 404, { error: 'Not found.' });
  }

  private async handleStudioMcpRequest(
    method: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    if (method !== 'POST') {
      writeJson(response, 405, { error: 'Method not allowed.' });
      return;
    }

    const presentedToken = readBearerToken(request);
    if (!presentedToken) {
      writeJson(response, 401, { error: 'Missing studio MCP bearer token.' });
      return;
    }

    const binding = this.gateway.resolveByToken(presentedToken);
    if (!binding) {
      writeJson(response, 401, {
        error: 'Unknown or revoked studio MCP turn token.',
      });
      return;
    }

    const bodyText = await readRequestBody(request);
    const result = handleStudioMcpJsonRpc({
      bodyText,
      caller: { threadId: binding.threadId, turnId: binding.turnId },
      host: {
        cancelDelegation: (taskId) => this.cancelDelegation(taskId),
        createDecision: (input) => this.createDecision(input),
        delegateTask: (input) => this.delegateTask(input),
        getDelegation: (taskId) => this.getDelegation(taskId),
        listDelegations: (parentThreadId) =>
          this.listDelegations(parentThreadId),
      },
    });

    if (result.body === null) {
      response.writeHead(result.statusCode);
      response.end();
      return;
    }

    writeJson(response, result.statusCode, result.body);
  }

  private async handleMcpGatewayRequest(
    method: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    if (method !== 'POST' && method !== 'GET' && method !== 'DELETE') {
      writeJson(response, 405, { error: 'Method not allowed.' });
      return;
    }

    const presentedToken = readBearerToken(request);
    if (!presentedToken) {
      writeJson(response, 401, { error: 'Missing gateway bearer token.' });
      return;
    }

    const binding = this.gateway.resolveByToken(presentedToken);
    if (!binding) {
      writeJson(response, 401, {
        error: 'Unknown or revoked gateway turn token.',
      });
      return;
    }

    if (!isAllowedUpstreamUrl(binding.upstreamEndpoint)) {
      writeJson(response, 502, {
        error: 'Invalid upstream Genfeed MCP endpoint.',
      });
      return;
    }

    const requestBody =
      method === 'POST' ? await readRequestBody(request) : undefined;
    const toolNamesByRequestId = requestBody
      ? indexMcpToolCallRequests(requestBody)
      : new Map<string, string>();

    const upstreamHeaders: Record<string, string> = {
      authorization: `Bearer ${binding.upstreamToken}`,
      [AGENT_LOCAL_TURN_THREAD_HEADER]: binding.threadId,
      [AGENT_LOCAL_TURN_TURN_HEADER]: binding.turnId,
    };

    for (const headerName of FORWARDED_REQUEST_HEADERS) {
      const rawValue = request.headers[headerName];
      if (typeof rawValue === 'string' && rawValue.trim()) {
        upstreamHeaders[headerName] = rawValue;
      }
    }

    const abortController = new AbortController();
    const timeoutSignal = AbortSignal.timeout(this.upstreamTimeoutMs);
    const onRequestClose = (): void => {
      if (!response.writableEnded) {
        abortController.abort();
      }
    };
    request.once('close', onRequestClose);

    let upstreamResponse: Awaited<ReturnType<LocalControlPlaneFetch>>;
    let responseBody: string;
    try {
      const combinedSignal = AbortSignal.any([
        abortController.signal,
        timeoutSignal,
      ]);
      upstreamResponse = await this.fetchImpl(binding.upstreamEndpoint, {
        ...(requestBody !== undefined ? { body: requestBody } : {}),
        headers: upstreamHeaders,
        method,
        signal: combinedSignal,
      });
      responseBody = await upstreamResponse.text();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Upstream MCP request failed.';
      this.options.log?.(
        'error',
        `local MCP gateway upstream failure turn=${binding.turnId}: ${message}`,
      );
      if (!response.headersSent) {
        writeJson(response, 502, {
          error: 'Genfeed MCP upstream request failed.',
        });
      }
      return;
    } finally {
      request.off('close', onRequestClose);
    }

    const responseContentType =
      upstreamResponse.headers.get('content-type') ?? 'application/json';
    if (
      upstreamResponse.status >= 200 &&
      upstreamResponse.status < 300 &&
      responseBody.length > 0
    ) {
      const extracted = extractMcpOutputsFromHttpResponse({
        bodyText: responseBody,
        contentType: responseContentType,
        toolNamesByRequestId,
      });
      if (extracted.length > 0) {
        const persisted = this.store.getRun(binding.turnId)
          ? this.store.recordRunOutputs(
              binding.turnId,
              binding.threadId,
              extracted,
            )
          : extracted;
        if (persisted.length > 0) {
          binding.onOutputs?.(persisted);
        }
      }
    }

    const outHeaders: Record<string, string | number> = {
      'content-length': Buffer.byteLength(responseBody, 'utf8'),
    };
    for (const headerName of FORWARDED_RESPONSE_HEADERS) {
      const value = upstreamResponse.headers.get(headerName);
      if (value) {
        outHeaders[headerName] = value;
      }
    }
    response.writeHead(upstreamResponse.status, outHeaders);
    response.end(responseBody);
  }
}
