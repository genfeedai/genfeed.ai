import type { IncomingHttpHeaders } from 'node:http';
import {
  AGENT_LOCAL_TURN_ID_PATTERN,
  AGENT_LOCAL_TURN_THREAD_HEADER,
  AGENT_LOCAL_TURN_TURN_HEADER,
} from '@genfeedai/contracts/constants';

/** The thread and turn of a conversation that runs on the caller's own CLI. */
export interface McpLocalTurn {
  threadId: string;
  turnId: string;
}

function readHeader(headers: IncomingHttpHeaders, name: string): string | null {
  const value = headers[name.toLowerCase()];
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === 'string' && AGENT_LOCAL_TURN_ID_PATTERN.test(single)
    ? single
    : null;
}

/**
 * Desktop names the thread and turn on every MCP call of a local CLI turn. The
 * API proves the thread belongs to the caller before it acts on them, so this
 * only reads them. A call with one of the two, or a malformed id, is an
 * ordinary call.
 */
export function readMcpLocalTurn(
  headers: IncomingHttpHeaders,
): McpLocalTurn | undefined {
  const threadId = readHeader(headers, AGENT_LOCAL_TURN_THREAD_HEADER);
  const turnId = readHeader(headers, AGENT_LOCAL_TURN_TURN_HEADER);
  return threadId && turnId ? { threadId, turnId } : undefined;
}
