import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import {
  GENFEED_BROWSER_MCP_SERVER_NAME,
  GENFEED_MCP_SERVER_NAME,
  GENFEED_STUDIO_MCP_SERVER_NAME,
} from '../cli-agent-runtime.constants';
import type { AcpRequestPermissionParams } from './acp-protocol.types';

/**
 * Tool identity for ACP calls comes from the structured `_meta.claudeCode.toolName`
 * field the agent adapter fills with the raw MCP tool id (`mcp__<server>__<tool>`).
 * The display `title` is free text that a model or another MCP server can shape,
 * so it never counts as proof of which server a call targets.
 */
const GENFEED_MCP_TOOL_ID_PATTERN = new RegExp(
  `^mcp__(?:${GENFEED_MCP_SERVER_NAME}|${GENFEED_STUDIO_MCP_SERVER_NAME}|${GENFEED_BROWSER_MCP_SERVER_NAME})__[a-z0-9][a-z0-9_-]*$`,
  'i',
);
const MAX_TRACKED_TOOL_CALLS = 512;

type AcpToolCall = NonNullable<AcpRequestPermissionParams['toolCall']>;

/** Reads the adapter-reported raw tool id from a `_meta` object, or null. */
export function readToolIdFromMeta(meta: unknown): string | null {
  if (!isRecord(meta) || !isRecord(meta.claudeCode)) {
    return null;
  }
  const toolName = meta.claudeCode.toolName;
  return typeof toolName === 'string' && toolName.trim()
    ? toolName.trim()
    : null;
}

export function isGenfeedMcpToolId(toolId: string | null): boolean {
  return toolId !== null && GENFEED_MCP_TOOL_ID_PATTERN.test(toolId);
}

/**
 * Remembers the tool id the agent reported when it announced a tool call, so a
 * later permission request for the same `toolCallId` can be attributed even when
 * the request itself carries no `_meta`. The first report for an id wins.
 */
export class AcpToolAttributionRegistry {
  private readonly toolIdByCallId = new Map<string, string>();

  recordSessionUpdate(update: unknown): void {
    if (!isRecord(update)) {
      return;
    }
    const kind = update.sessionUpdate ?? update.type;
    if (kind !== 'tool_call' && kind !== 'tool_call_update') {
      return;
    }
    const toolCallId =
      typeof update.toolCallId === 'string' ? update.toolCallId.trim() : '';
    const toolId = readToolIdFromMeta(update._meta);
    if (!toolCallId || !toolId || this.toolIdByCallId.has(toolCallId)) {
      return;
    }
    if (this.toolIdByCallId.size >= MAX_TRACKED_TOOL_CALLS) {
      const oldest = this.toolIdByCallId.keys().next().value;
      if (oldest !== undefined) {
        this.toolIdByCallId.delete(oldest);
      }
    }
    this.toolIdByCallId.set(toolCallId, toolId);
  }

  /** Returns the tool call with attribution filled in from earlier updates. */
  attribute(toolCall: AcpToolCall | undefined): AcpToolCall | undefined {
    if (!toolCall || readToolIdFromMeta(toolCall._meta)) {
      return toolCall;
    }
    const toolId = toolCall.toolCallId
      ? this.toolIdByCallId.get(toolCall.toolCallId.trim())
      : undefined;
    if (!toolId) {
      return toolCall;
    }
    return {
      ...toolCall,
      _meta: {
        ...(isRecord(toolCall._meta) ? toolCall._meta : {}),
        claudeCode: { toolName: toolId },
      },
    };
  }
}
