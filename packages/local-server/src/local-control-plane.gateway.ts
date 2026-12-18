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
  type LocalControlPlaneFetch,
  parseJsonObject,
  parseRemoteScopes,
  REMOTE_SESSION_PATH_PATTERN,
  readBearerToken,
  readRequestBody,
  STREAM_PATH_PATTERN,
  writeJson,
} from './local-control-plane.http';
import type { LocalRunStore } from './local-run-store';
import type { McpGatewayRegistry } from './mcp-gateway.registry';
import {
  extractMcpOutputsFromHttpResponse,
  indexMcpToolCallRequests,
} from './mcp-output-extractor';
import type { RemoteExchangeResult } from './remote-session-auth';

const SSE_FRAME_END = /\r?\n\r?\n/;
/** How often an open SSE stream re-validates its bearer token. */
const STREAM_REAUTH_INTERVAL_MS = 5_000;

export function serveEphemeralStreamRequest(params: {
  /**
   * Closers for every open SSE stream. The server drains this set on shutdown
   * so `server.close()` is not held open by long-lived subscribers.
   */
  activeStreams?: Set<() => void>;
  authorize: () => boolean;
  method: string;
  outputHub: EphemeralOutputHub;
  pathname: string;
  request: IncomingMessage;
  response: ServerResponse;
}): void {
  const {
    activeStreams,
    authorize,
    method,
    outputHub,
    pathname,
    request,
    response,
  } = params;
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
  // Send the headers now so subscribers see the stream open before any output.
  response.flushHeaders();
  for (const chunk of buffered) {
    response.write(`data: ${JSON.stringify(chunk)}\n\n`);
  }
  let isClosed = false;
  let reauthTimer: ReturnType<typeof setInterval> | null = null;
  let unsubscribe: () => void = () => undefined;
  const closeStream = (): void => {
    if (isClosed) {
      return;
    }
    isClosed = true;
    unsubscribe();
    if (reauthTimer) {
      clearInterval(reauthTimer);
      reauthTimer = null;
    }
    activeStreams?.delete(closeStream);
    if (!response.writableEnded) {
      response.end();
    }
  };
  activeStreams?.add(closeStream);
  unsubscribe = outputHub.subscribe(turnId, (chunk) => {
    if (isClosed || response.writableEnded) {
      return;
    }
    // The token was only checked at open; re-check so a revoked or expired
    // session stops receiving output immediately.
    if (!authorize()) {
      closeStream();
      return;
    }
    response.write(`data: ${JSON.stringify(chunk)}\n\n`);
  });
  reauthTimer = setInterval(() => {
    if (!authorize()) {
      closeStream();
    }
  }, STREAM_REAUTH_INTERVAL_MS);
  reauthTimer.unref?.();
  request.once('close', closeStream);
}

export async function proxyMcpGatewayRequest(params: {
  activeStreams?: Set<() => void>;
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
    activeStreams,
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

  const initialBinding = gateway.resolveByToken(presentedToken);
  if (!initialBinding) {
    writeJson(response, 401, {
      error: 'Unknown or revoked gateway turn token.',
    });
    return;
  }

  if (!isAllowedUpstreamUrl(initialBinding.upstreamEndpoint)) {
    writeJson(response, 502, {
      error: 'Invalid upstream Genfeed MCP endpoint.',
    });
    return;
  }

  let requestBody: string | undefined;
  if (method === 'POST') {
    try {
      requestBody = await readRequestBody(request);
    } catch {
      if (!response.headersSent) {
        writeJson(response, 400, { error: 'Invalid request body.' });
      }
      return;
    }
  }

  // The turn may have been revoked while the body was uploading. Re-resolve so
  // a revoked token never reaches the upstream with the injected credential.
  const binding = gateway.resolveByToken(presentedToken);
  if (!binding) {
    writeJson(response, 401, {
      error: 'Unknown or revoked gateway turn token.',
    });
    return;
  }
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
  } catch (error) {
    request.off('close', onRequestClose);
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
  }

  const responseContentType =
    upstreamResponse.headers.get('content-type') ?? 'application/json';
  const isEventStream = responseContentType
    .toLowerCase()
    .includes('text/event-stream');

  const outHeaders: Record<string, string | number> = {};
  for (const headerName of FORWARDED_RESPONSE_HEADERS) {
    const value = upstreamResponse.headers.get(headerName);
    if (value) {
      outHeaders[headerName] = value;
    }
  }

  const recordOutputs = (bodyText: string): void => {
    if (
      upstreamResponse.status < 200 ||
      upstreamResponse.status >= 300 ||
      bodyText.length === 0
    ) {
      return;
    }
    const extracted = extractMcpOutputsFromHttpResponse({
      bodyText,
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
  };

  // Relay SSE incrementally so progress/notification frames reach the CLI
  // agent as they happen instead of after the upstream stream completes.
  if (isEventStream && upstreamResponse.body) {
    const reader = upstreamResponse.body.getReader();
    const decoder = new TextDecoder();
    let pendingFrame = '';
    let isClientClosed = false;
    const closeRelay = (): void => {
      isClientClosed = true;
      abortController.abort();
    };
    activeStreams?.add(closeRelay);
    response.writeHead(upstreamResponse.status, outHeaders);
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        // Stop relaying the moment the turn token is revoked mid-stream.
        if (isClientClosed || !gateway.resolveByToken(presentedToken)) {
          abortController.abort();
          break;
        }
        const frames = (
          pendingFrame + decoder.decode(value, { stream: true })
        ).split(SSE_FRAME_END);
        pendingFrame = frames.pop() ?? '';
        for (const frame of frames) {
          recordOutputs(frame);
        }
        response.write(Buffer.from(value));
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Upstream MCP stream failed.';
      log?.(
        'error',
        `local MCP gateway upstream stream failure turn=${binding.turnId}: ${message}`,
      );
    } finally {
      activeStreams?.delete(closeRelay);
      request.off('close', onRequestClose);
      if (!response.writableEnded) {
        response.end();
      }
    }
    return;
  }

  let responseBody: string;
  try {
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

  if (!gateway.resolveByToken(presentedToken)) {
    writeJson(response, 401, { error: 'Revoked gateway turn token.' });
    return;
  }
  recordOutputs(responseBody);
  outHeaders['content-length'] = Buffer.byteLength(responseBody, 'utf8');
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
