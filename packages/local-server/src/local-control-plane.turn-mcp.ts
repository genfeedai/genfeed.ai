import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  type BrowserMcpHost,
  handleBrowserMcpJsonRpc,
} from './browser-mcp-router';
import {
  readBearerToken,
  readRequestBody,
  writeJson,
} from './local-control-plane.http';
import type {
  McpGatewayRegistry,
  McpGatewayTurnBinding,
} from './mcp-gateway.registry';

/**
 * Reads one MCP call to a local tool server and resolves the turn it belongs
 * to. Writes the error response and returns `null` when there is none.
 */
export async function readTurnMcpCall(
  gateway: Pick<McpGatewayRegistry, 'resolveByToken'>,
  label: string,
  method: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<{ binding: McpGatewayTurnBinding; bodyText: string } | null> {
  if (method !== 'POST') {
    writeJson(response, 405, { error: 'Method not allowed.' });
    return null;
  }

  const presentedToken = readBearerToken(request);
  if (!presentedToken) {
    writeJson(response, 401, { error: `Missing ${label} MCP bearer token.` });
    return null;
  }

  const unknownToken = {
    error: `Unknown or revoked ${label} MCP turn token.`,
  };
  if (!gateway.resolveByToken(presentedToken)) {
    writeJson(response, 401, unknownToken);
    return null;
  }

  let bodyText: string;
  try {
    bodyText = await readRequestBody(request);
  } catch {
    writeJson(response, 400, { error: 'Invalid request body.' });
    return null;
  }

  // Re-resolve after the body upload: the turn may have been revoked.
  const binding = gateway.resolveByToken(presentedToken);
  if (!binding) {
    writeJson(response, 401, unknownToken);
    return null;
  }
  return { binding, bodyText };
}

export async function serveBrowserMcpRequest(
  gateway: Pick<McpGatewayRegistry, 'resolveByToken'>,
  host: BrowserMcpHost,
  method: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const call = await readTurnMcpCall(
    gateway,
    'browser',
    method,
    request,
    response,
  );
  if (!call) return;
  const { threadId, turnId } = call.binding;
  // An agent that gave up must not have its action happen later.
  const caller = new AbortController();
  response.once('close', () => caller.abort());
  const result = await handleBrowserMcpJsonRpc({
    bodyText: call.bodyText,
    caller: { threadId, turnId },
    host,
    signal: caller.signal,
  });
  if (result.body) {
    writeJson(response, result.statusCode, result.body);
    return;
  }
  response.writeHead(result.statusCode);
  response.end();
}
