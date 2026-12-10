import crypto from 'node:crypto';
import http, {
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import {
  type AgentExternalRuntimeKey,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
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
  proxyMcpGatewayRequest,
  serveEphemeralStreamRequest,
  serveRemoteAuthRequest,
} from './local-control-plane.gateway';
import {
  DECISION_ANSWER_PATH_PATTERN,
  DECISION_WITHDRAW_PATH_PATTERN,
  DELEGATION_CANCEL_PATH_PATTERN,
  isDecisionStatus,
  isLocalRunStatus,
  type LocalControlPlaneFetch,
  parseJsonObject,
  RUN_EVENTS_PATH_PATTERN,
  readBearerToken,
  readRequestBody,
  SINGLE_RUN_PATH_PATTERN,
  THREAD_FORK_PATH_PATTERN,
  THREAD_LINEAGE_PATH_PATTERN,
  writeJson,
} from './local-control-plane.http';
import {
  type CreateCreativeDecisionInput,
  type ListLocalRunsOptions,
  type LocalRunEventRecord,
  type LocalRunRecord,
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
  type LocalProviderSwitchPlan,
  planProviderSwitch,
} from './provider-capabilities';
import { serveRemoteCompanionPage } from './remote-companion-page';
import {
  type RemoteExchangeResult,
  RemoteSessionAuthManager,
} from './remote-session-auth';
import { handleStudioMcpJsonRpc } from './studio-mcp-router';

export const GENFEED_MCP_GATEWAY_PATH = '/mcp/up/genfeed';
export const GENFEED_STUDIO_MCP_PATH = '/mcp/studio';
export const GENFEED_COMPANION_PATH = '/companion';

const LOOPBACK_HOST = '127.0.0.1';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 120_000;
/** Grace period before lingering connections are force-closed on shutdown. */
const SHUTDOWN_GRACE_MS = 1_000;

export type { LocalControlPlaneFetch };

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
  private readonly delegationCancelledListeners = new Set<
    (delegation: IDesktopLocalDelegationRecord) => void
  >();
  private readonly delegationRequestedListeners = new Set<
    (delegation: IDesktopLocalDelegationRecord) => void
  >();
  private readonly activeStreams = new Set<() => void>();
  private readonly stateListeners = new Set<() => void>();
  private store: LocalRunStore;
  private databasePath: string;
  private readonly upstreamTimeoutMs: number;
  private address: LocalControlPlaneServerAddress | null = null;
  private server: Server | null = null;

  constructor(private readonly options: LocalControlPlaneServerOptions) {
    this.databasePath = options.databasePath;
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

  onDelegationRequested(
    listener: (delegation: IDesktopLocalDelegationRecord) => void,
  ): () => void {
    this.delegationRequestedListeners.add(listener);
    return () => {
      this.delegationRequestedListeners.delete(listener);
    };
  }

  onDelegationCancelled(
    listener: (delegation: IDesktopLocalDelegationRecord) => void,
  ): () => void {
    this.delegationCancelledListeners.add(listener);
    return () => {
      this.delegationCancelledListeners.delete(listener);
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
      studioEndpoint: this.address.studioMcpUrl,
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
    for (const listener of this.delegationRequestedListeners) {
      listener(record);
    }
    return record;
  }

  updateDelegationStatus(input: {
    childThreadId?: string | null;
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
    const record = this.updateDelegationStatus({
      status: 'cancelled',
      summary: 'Cancelled by operator.',
      taskId,
    });
    if (record) {
      for (const listener of this.delegationCancelledListeners) {
        listener(record);
      }
    }
    return record;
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

  /**
   * Re-points the control plane at another SQLite file (a different account or
   * server). Everything bound to the previous store is torn down first: turn
   * tokens, remote companion sessions, open streams and buffered output, so
   * no data or credential crosses the account boundary.
   */
  switchStorage(databasePath: string): boolean {
    if (databasePath === this.databasePath) {
      return false;
    }
    this.gateway.revokeAll();
    this.remoteAuth.revokeAll();
    this.outputHub.clearAll();
    for (const closeStream of [...this.activeStreams]) {
      closeStream();
    }
    this.activeStreams.clear();
    this.store.close();
    this.databasePath = databasePath;
    this.store = new LocalRunStore(databasePath, { now: this.options.now });
    this.store.retireOrphanedRuns();
    this.emitStateChanged();
    return true;
  }

  getDatabasePath(): string {
    return this.databasePath;
  }

  async stop(): Promise<void> {
    this.gateway.revokeAll();
    this.remoteAuth.revokeAll();
    this.outputHub.clearAll();
    this.stateListeners.clear();

    // Open SSE subscribers and relayed upstream streams never end on their
    // own, so `server.close()` would wait on them forever and hang app quit.
    for (const closeStream of [...this.activeStreams]) {
      closeStream();
    }
    this.activeStreams.clear();

    const activeServer = this.server;
    this.server = null;
    this.address = null;

    if (activeServer) {
      await new Promise<void>((resolve) => {
        const forceCloseTimer = setTimeout(() => {
          activeServer.closeAllConnections?.();
        }, SHUTDOWN_GRACE_MS);
        activeServer.close(() => {
          clearTimeout(forceCloseTimer);
          resolve();
        });
        activeServer.closeIdleConnections?.();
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

  /**
   * Reads a request body, then re-checks authorization. Auth is evaluated
   * before the (potentially slow) upload, so a session revoked mid-upload must
   * not be allowed to complete a mutation. Writes the error response and
   * returns `null` when the request must not proceed.
   */
  private async readAuthorizedBody(
    request: IncomingMessage,
    response: ServerResponse,
    requiredScope: DesktopRemoteSessionScope,
  ): Promise<string | null> {
    let bodyText: string;
    try {
      bodyText = await readRequestBody(request);
    } catch {
      writeJson(response, 400, { error: 'Invalid request body.' });
      return null;
    }
    if (!this.authorizeApiRequest(request, requiredScope)) {
      writeJson(response, 401, { error: 'Unauthorized.' });
      return null;
    }
    return bodyText;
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

    if (method === 'GET' && pathname === GENFEED_COMPANION_PATH) {
      serveRemoteCompanionPage(response);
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
      const forkBody = await this.readAuthorizedBody(
        request,
        response,
        'studio:operate',
      );
      if (forkBody === null) {
        return;
      }
      const body = parseJsonObject(forkBody) ?? {};
      try {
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
      } catch (error) {
        writeJson(response, 400, {
          error: error instanceof Error ? error.message : 'Invalid fork.',
        });
      }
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

    if (pathname.startsWith('/v1/studio/delegations')) {
      await this.handleStudioDelegationsApiRequest(
        method,
        parsedUrl,
        request,
        response,
      );
      return;
    }

    if (pathname.startsWith('/v1/studio/decisions')) {
      await this.handleStudioDecisionsApiRequest(
        method,
        parsedUrl,
        request,
        response,
      );
      return;
    }

    writeJson(response, 404, { error: 'Not found.' });
  }

  private async handleStudioDelegationsApiRequest(
    method: string,
    parsedUrl: URL,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const pathname = parsedUrl.pathname;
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
        const delegationBody = await this.readAuthorizedBody(
          request,
          response,
          'studio:operate',
        );
        if (delegationBody === null) {
          return;
        }
        const body = parseJsonObject(delegationBody);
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
        const optStr = (value: unknown) =>
          typeof value === 'string' ? value : undefined;
        let delegation: IDesktopLocalDelegationRecord;
        try {
          delegation = this.delegateTask({
            brandId: optStr(body.brandId),
            brief: body.brief,
            childThreadId: optStr(body.childThreadId),
            model: optStr(body.model),
            parentThreadId: body.parentThreadId,
            role: body.role,
            runtimeKey: isAgentExternalRuntimeKey(body.runtimeKey)
              ? body.runtimeKey
              : undefined,
            title: body.title,
            workflowSlug: optStr(body.workflowSlug),
            workspaceFolder: optStr(body.workspaceFolder),
          });
        } catch (error) {
          writeJson(response, 400, {
            error:
              error instanceof Error ? error.message : 'Invalid delegation.',
          });
          return;
        }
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

    writeJson(response, 404, { error: 'Not found.' });
  }

  private async handleStudioDecisionsApiRequest(
    method: string,
    parsedUrl: URL,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const pathname = parsedUrl.pathname;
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
      const answerBody = await this.readAuthorizedBody(
        request,
        response,
        'studio:decide',
      );
      if (answerBody === null) {
        return;
      }
      const body = parseJsonObject(answerBody);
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
          writeJson(response, 404, { error: 'Pending decision not found.' });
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
      const withdrawBody = await this.readAuthorizedBody(
        request,
        response,
        'studio:decide',
      );
      if (withdrawBody === null) {
        return;
      }
      const body = parseJsonObject(withdrawBody) ?? {};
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
    serveEphemeralStreamRequest({
      activeStreams: this.activeStreams,
      authorize: () => this.authorizeApiRequest(request, 'studio:read'),
      method,
      outputHub: this.outputHub,
      pathname,
      request,
      response,
    });
  }

  private async handleRemoteAuthRequest(
    method: string,
    pathname: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    await serveRemoteAuthRequest({
      authorizeLocal: () =>
        this.authorizeApiRequest(request, 'studio:operate', false),
      createPairing: (scopes) => this.createRemotePairing(scopes),
      exchangePairing: (code, label, scopes) =>
        this.exchangeRemotePairing(code, label, scopes),
      listSessions: () => this.listRemoteSessions(),
      method,
      pathname,
      request,
      response,
      revokeSession: (sessionId) => this.revokeRemoteSession(sessionId),
    });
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

    if (!this.gateway.resolveByToken(presentedToken)) {
      writeJson(response, 401, {
        error: 'Unknown or revoked studio MCP turn token.',
      });
      return;
    }

    let bodyText: string;
    try {
      bodyText = await readRequestBody(request);
    } catch {
      writeJson(response, 400, { error: 'Invalid request body.' });
      return;
    }

    // Re-resolve after the body upload: the turn may have been revoked.
    const binding = this.gateway.resolveByToken(presentedToken);
    if (!binding) {
      writeJson(response, 401, {
        error: 'Unknown or revoked studio MCP turn token.',
      });
      return;
    }

    const result = handleStudioMcpJsonRpc({
      bodyText,
      caller: {
        brandId: binding.brandId,
        threadId: binding.threadId,
        turnId: binding.turnId,
        workspaceFolder: binding.workspaceFolder,
      },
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
    await proxyMcpGatewayRequest({
      activeStreams: this.activeStreams,
      fetchImpl: this.fetchImpl,
      gateway: this.gateway,
      log: this.options.log,
      method,
      request,
      response,
      store: this.store,
      upstreamTimeoutMs: this.upstreamTimeoutMs,
    });
  }
}
