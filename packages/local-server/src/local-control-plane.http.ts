import type { IncomingMessage, ServerResponse } from 'node:http';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  DesktopCreativeDecisionStatus,
  DesktopRemoteSessionScope,
} from '@genfeedai/contracts/desktop';
import type { LocalRunStatus } from './local-run-store.helpers';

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
  /** Optional streaming body; when present SSE responses are relayed incrementally. */
  body?: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}>;

const MAX_REQUEST_BODY_BYTES = 10 * 1024 * 1024;

export const RUN_EVENTS_PATH_PATTERN = /^\/v1\/runs\/([^/]+)\/events$/;
export const SINGLE_RUN_PATH_PATTERN = /^\/v1\/runs\/([^/]+)$/;
export const THREAD_FORK_PATH_PATTERN = /^\/v1\/threads\/([^/]+)\/fork$/;
export const THREAD_LINEAGE_PATH_PATTERN = /^\/v1\/threads\/([^/]+)\/lineage$/;
export const DELEGATION_CANCEL_PATH_PATTERN =
  /^\/v1\/studio\/delegations\/([^/]+)\/cancel$/;
export const DECISION_ANSWER_PATH_PATTERN =
  /^\/v1\/studio\/decisions\/([^/]+)\/answer$/;
export const DECISION_WITHDRAW_PATH_PATTERN =
  /^\/v1\/studio\/decisions\/([^/]+)\/withdraw$/;
export const STREAM_PATH_PATTERN = /^\/v1\/streams\/([^/]+)$/;
export const REMOTE_SESSION_PATH_PATTERN = /^\/v1\/remote\/sessions\/([^/]+)$/;

export const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'content-type',
  'last-event-id',
  'mcp-method',
  'mcp-name',
  'mcp-protocol-version',
  'mcp-session-id',
] as const;

export const FORWARDED_RESPONSE_HEADERS = [
  'cache-control',
  'content-type',
  'mcp-session-id',
] as const;

export function readBearerToken(request: IncomingMessage): string | null {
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

export function isAllowedUpstreamUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function writeJson(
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

export function readRequestBody(request: IncomingMessage): Promise<string> {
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

export function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function isLocalRunStatus(
  value: string | null,
): value is LocalRunStatus {
  return (
    value === 'running' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'cancelled'
  );
}

export function isDecisionStatus(
  value: string | null,
): value is DesktopCreativeDecisionStatus {
  return value === 'pending' || value === 'answered' || value === 'withdrawn';
}

export function parseRemoteScopes(raw: unknown): DesktopRemoteSessionScope[] {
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
