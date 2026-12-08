import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  AGENT_LOCAL_TURN_THREAD_HEADER,
  AGENT_LOCAL_TURN_TURN_HEADER,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type {
  DesktopRemoteSessionScope,
  IDesktopRemotePairingResult,
  IDesktopRemoteSessionRecord,
} from '@genfeedai/contracts/desktop';
import type { EphemeralOutputHub } from './ephemeral-output-hub';
import {
  FORWARDED_REQUEST_HEADERS,
  FORWARDED_RESPONSE_HEADERS,
  isAllowedUpstreamUrl,
  parseJsonObject,
  parseRemoteScopes,
  REMOTE_SESSION_PATH_PATTERN,
  readBearerToken,
  readRequestBody,
  STREAM_PATH_PATTERN,
  writeJson,
} from './local-control-plane.http';
import type { LocalControlPlaneFetch } from './local-control-plane.server';
import type { LocalRunStore } from './local-run-store';
import type { McpGatewayRegistry } from './mcp-gateway.registry';
import {
  extractMcpOutputsFromHttpResponse,
  indexMcpToolCallRequests,
} from './mcp-output-extractor';
import type { RemoteExchangeResult } from './remote-session-auth';

export function serveEphemeralStreamRequest(params: {
  authorize: () => boolean;
  method: string;
  outputHub: EphemeralOutputHub;
  pathname: string;
  request: IncomingMessage;
  response: ServerResponse;
}): void {
  const { authorize, method, outputHub, pathname, request, response } = params;
  if (!authorize()) {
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
  const buffered = outputHub.getBuffered(turnId);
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
  const unsubscribe = outputHub.subscribe(turnId, (chunk) => {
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

export async function proxyMcpGatewayRequest(params: {
  fetchImpl: LocalControlPlaneFetch;
  gateway: McpGatewayRegistry;
  log?: (level: 'error' | 'info', message: string) => void;
  method: string;
  request: IncomingMessage;
  response: ServerResponse;
  store: LocalRunStore;
  upstreamTimeoutMs: number;
}): Promise<void> {
  const {
    fetchImpl,
    gateway,
    log,
    method,
    request,
    response,
    store,
    upstreamTimeoutMs,
  } = params;

  if (method !== 'POST' && method !== 'GET' && method !== 'DELETE') {
    writeJson(response, 405, { error: 'Method not allowed.' });
    return;
  }

  const presentedToken = readBearerToken(request);
  if (!presentedToken) {
    writeJson(response, 401, { error: 'Missing gateway bearer token.' });
    return;
  }

  const binding = gateway.resolveByToken(presentedToken);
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
  const timeoutSignal = AbortSignal.timeout(upstreamTimeoutMs);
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
    upstreamResponse = await fetchImpl(binding.upstreamEndpoint, {
      ...(requestBody !== undefined ? { body: requestBody } : {}),
      headers: upstreamHeaders,
      method,
      signal: combinedSignal,
    });
    responseBody = await upstreamResponse.text();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Upstream MCP request failed.';
    log?.(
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
      const persisted = store.getRun(binding.turnId)
        ? store.recordRunOutputs(binding.turnId, binding.threadId, extracted)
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

export async function serveRemoteAuthRequest(params: {
  authorizeLocal: () => boolean;
  createPairing: (
    scopes: DesktopRemoteSessionScope[],
  ) => IDesktopRemotePairingResult;
  exchangePairing: (
    code: string,
    label: string,
    requestedScopes?: DesktopRemoteSessionScope[],
  ) => RemoteExchangeResult | null;
  listSessions: () => IDesktopRemoteSessionRecord[];
  method: string;
  pathname: string;
  request: IncomingMessage;
  response: ServerResponse;
  revokeSession: (sessionId: string) => boolean;
}): Promise<void> {
  const {
    authorizeLocal,
    createPairing,
    exchangePairing,
    listSessions,
    method,
    pathname,
    request,
    response,
    revokeSession,
  } = params;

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
    const exchanged = exchangePairing(body.code, label, requestedScopes);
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

  if (!authorizeLocal()) {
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
    writeJson(response, 201, { pairing: createPairing(scopes) });
    return;
  }

  if (pathname === '/v1/remote/sessions' && method === 'GET') {
    writeJson(response, 200, { sessions: listSessions() });
    return;
  }

  const sessionMatch = REMOTE_SESSION_PATH_PATTERN.exec(pathname);
  if (sessionMatch?.[1] && method === 'DELETE') {
    const revoked = revokeSession(decodeURIComponent(sessionMatch[1]));
    if (!revoked) {
      writeJson(response, 404, { error: 'Remote session not found.' });
      return;
    }
    writeJson(response, 200, { revoked: true });
    return;
  }

  writeJson(response, 404, { error: 'Not found.' });
}
