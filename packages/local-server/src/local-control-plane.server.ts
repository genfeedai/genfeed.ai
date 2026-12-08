import crypto from 'node:crypto';
import http, {
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import {
  AGENT_LOCAL_TURN_THREAD_HEADER,
  AGENT_LOCAL_TURN_TURN_HEADER,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type { IDesktopCliAgentMcpOutput } from '@genfeedai/contracts/desktop';
import {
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

export const GENFEED_MCP_GATEWAY_PATH = '/mcp/up/genfeed';
const LOOPBACK_HOST = '127.0.0.1';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 120_000;
const MAX_REQUEST_BODY_BYTES = 10 * 1024 * 1024;
const RUN_EVENTS_PATH_PATTERN = /^\/v1\/runs\/([^/]+)\/events$/;
const SINGLE_RUN_PATH_PATTERN = /^\/v1\/runs\/([^/]+)$/;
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

function isLocalRunStatus(value: string | null): value is LocalRunStatus {
  return (
    value === 'running' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'cancelled'
  );
}

/**
 * Standalone loopback control-plane server for Genfeed Desktop and localhost
 * mode. Owns the SQLite WAL run store and the last-hop Genfeed MCP Gateway
 * (`/mcp/up/genfeed`) so child CLI/ACP agents never see raw `gf_` tokens.
 */
export class LocalControlPlaneServer {
  private readonly controlToken =
    `gfc_${crypto.randomBytes(24).toString('base64url')}`;
  private readonly fetchImpl: LocalControlPlaneFetch;
  private readonly gateway: McpGatewayRegistry;
  private readonly store: LocalRunStore;
  private readonly upstreamTimeoutMs: number;
  private address: LocalControlPlaneServerAddress | null = null;
  private server: Server | null = null;

  constructor(private readonly options: LocalControlPlaneServerOptions) {
    this.store = new LocalRunStore(options.databasePath, {
      now: options.now,
    });
    this.gateway = new McpGatewayRegistry({ now: options.now });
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
    };

    this.options.log?.('info', `local control plane listening on ${baseUrl}`);
    return this.address;
  }

  getAddress(): LocalControlPlaneServerAddress | null {
    return this.address;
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
    return {
      endpoint: this.address.mcpGatewayUrl,
      revoke: () => {
        this.gateway.revokeTurn(binding.turnId);
      },
      turnToken: binding.turnToken,
    };
  }

  recordRunStart(input: RecordRunStartInput): LocalRunRecord {
    return this.store.recordRunStart(input);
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
    return this.store.recordRunFinish(input);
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

  async stop(): Promise<void> {
    this.gateway.revokeAll();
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
        service: 'genfeed-local-control-plane',
      });
      return;
    }

    if (pathname === GENFEED_MCP_GATEWAY_PATH) {
      await this.handleMcpGatewayRequest(method, request, response);
      return;
    }

    if (pathname.startsWith('/v1/runs')) {
      this.handleRunsInspectionRequest(method, parsedUrl, request, response);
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
    const token = readBearerToken(request);
    if (!token || !timingSafeTokenEqual(token, this.controlToken)) {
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
