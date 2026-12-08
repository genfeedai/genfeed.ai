import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type { IDesktopCliAgentMcpOutput } from '@genfeedai/contracts/desktop';

const GENFEED_MCP_TOOL_PREFIX = 'mcp__genfeed__';
const SAFE_OUTPUT_URL_PATTERN = /^(?:https?:\/\/|\/)/i;
const VIDEO_URL_PATTERN = /\.(?:mp4|mov|webm)(?:[?#]|$)/i;
const AUDIO_URL_PATTERN = /\.(?:mp3|wav|m4a|ogg)(?:[?#]|$)/i;
const LINE_SPLIT_PATTERN = /\r?\n/;

export function stripGenfeedMcpToolPrefix(name: string): string {
  return name.startsWith(GENFEED_MCP_TOOL_PREFIX)
    ? name.slice(GENFEED_MCP_TOOL_PREFIX.length)
    : name;
}

function inferMediaKind(url: string): 'audio' | 'image' | 'video' {
  if (VIDEO_URL_PATTERN.test(url)) {
    return 'video';
  }
  if (AUDIO_URL_PATTERN.test(url)) {
    return 'audio';
  }
  return 'image';
}

function parseJsonIfString(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return value;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

export function buildMcpOutputKey(output: IDesktopCliAgentMcpOutput): string {
  return [
    output.toolName,
    output.kind,
    output.assetId ?? '',
    output.url ?? '',
    output.textContent ?? '',
    output.threadSegments ? output.threadSegments.join('\n') : '',
  ].join('|');
}

function extractFromRecord(
  normalizedName: string,
  record: Record<string, unknown>,
  seenUrls: Set<string>,
  outputs: IDesktopCliAgentMcpOutput[],
): void {
  const title =
    typeof record.title === 'string' && record.title.trim()
      ? record.title.trim()
      : undefined;
  const platform =
    typeof record.platform === 'string' && record.platform.trim()
      ? record.platform.trim()
      : undefined;
  const assetId =
    typeof record.assetId === 'string'
      ? record.assetId
      : typeof record.id === 'string'
        ? record.id
        : undefined;
  const thumbnailUrl =
    typeof record.thumbnailUrl === 'string' &&
    SAFE_OUTPUT_URL_PATTERN.test(record.thumbnailUrl)
      ? record.thumbnailUrl
      : undefined;

  const pushUrl = (
    url: unknown,
    kindOverride?: 'audio' | 'image' | 'video',
  ): void => {
    if (
      typeof url !== 'string' ||
      !SAFE_OUTPUT_URL_PATTERN.test(url) ||
      seenUrls.has(url)
    ) {
      return;
    }
    seenUrls.add(url);
    outputs.push({
      ...(assetId ? { assetId } : {}),
      kind: kindOverride ?? inferMediaKind(url),
      ...(platform ? { platform } : {}),
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      ...(title ? { title } : {}),
      toolName: normalizedName,
      url,
    });
  };

  pushUrl(record.imageUrl, 'image');
  pushUrl(record.videoUrl, 'video');
  pushUrl(record.audioUrl, 'audio');
  pushUrl(record.mediaUrl);
  pushUrl(record.url);

  if (Array.isArray(record.images)) {
    for (const item of record.images) {
      pushUrl(isRecord(item) ? item.url : item, 'image');
    }
  }
  if (Array.isArray(record.videos)) {
    for (const item of record.videos) {
      pushUrl(isRecord(item) ? item.url : item, 'video');
    }
  }
  if (Array.isArray(record.audio)) {
    for (const item of record.audio) {
      pushUrl(isRecord(item) ? item.url : item, 'audio');
    }
  }

  const threadSegments = Array.isArray(record.tweets)
    ? record.tweets
        .filter((segment): segment is string => typeof segment === 'string')
        .map((segment) => segment.trim())
        .filter(Boolean)
    : undefined;

  const textContent =
    typeof record.textContent === 'string' && record.textContent.trim()
      ? record.textContent.trim()
      : typeof record.postContent === 'string' && record.postContent.trim()
        ? record.postContent.trim()
        : undefined;

  if ((threadSegments && threadSegments.length > 0) || textContent) {
    outputs.push({
      ...(assetId ? { assetId } : {}),
      kind: 'text',
      ...(platform ? { platform } : {}),
      textContent: textContent ?? threadSegments?.[0],
      ...(threadSegments && threadSegments.length > 0
        ? { threadSegments }
        : {}),
      ...(title ? { title } : {}),
      toolName: normalizedName,
    });
  }
}

/**
 * Extracts structured media and draft/post artifacts from a completed Genfeed
 * MCP tool payload (raw object, JSON string, or MCP `content[]` wrapper).
 */
export function extractMcpOutputsFromToolResult(
  toolName: string,
  rawOutput: unknown,
): IDesktopCliAgentMcpOutput[] {
  const normalizedName = stripGenfeedMcpToolPrefix(toolName);
  const parsed = parseJsonIfString(rawOutput);
  if (!isRecord(parsed)) {
    return [];
  }

  const outputs: IDesktopCliAgentMcpOutput[] = [];
  const seenUrls = new Set<string>();
  const seenKeys = new Set<string>();

  const collectCandidate = (candidate: unknown): void => {
    const resolved = parseJsonIfString(candidate);
    if (!isRecord(resolved)) {
      return;
    }
    const target = isRecord(resolved.data) ? resolved.data : resolved;
    const before = outputs.length;
    extractFromRecord(normalizedName, target, seenUrls, outputs);
    for (let index = outputs.length - 1; index >= before; index -= 1) {
      const entry = outputs[index];
      if (!entry) {
        continue;
      }
      const key = buildMcpOutputKey(entry);
      if (seenKeys.has(key)) {
        outputs.splice(index, 1);
      } else {
        seenKeys.add(key);
      }
    }
  };

  if (isRecord(parsed.structuredContent)) {
    collectCandidate(parsed.structuredContent);
  }

  if (Array.isArray(parsed.content)) {
    for (const block of parsed.content) {
      if (
        isRecord(block) &&
        block.type === 'text' &&
        typeof block.text === 'string'
      ) {
        collectCandidate(block.text);
      } else if (isRecord(block) && isRecord(block.resource)) {
        collectCandidate(block.resource);
      }
    }
  }

  collectCandidate(parsed);
  return outputs;
}

/**
 * Parses a JSON-RPC MCP HTTP or Streamable HTTP SSE response body and extracts
 * any structured outputs belonging to completed `tools/call` responses.
 */
export function extractMcpOutputsFromHttpResponse(params: {
  bodyText: string;
  contentType: string;
  toolNamesByRequestId: ReadonlyMap<string, string>;
}): IDesktopCliAgentMcpOutput[] {
  const { bodyText, contentType, toolNamesByRequestId } = params;
  const trimmed = bodyText.trim();
  if (!trimmed) {
    return [];
  }

  const payloads: unknown[] = [];
  if (contentType.toLowerCase().includes('text/event-stream')) {
    let dataLines: string[] = [];
    const flushEvent = (): void => {
      if (dataLines.length === 0) {
        return;
      }
      const joined = dataLines.join('\n').trim();
      dataLines = [];
      if (!joined) {
        return;
      }
      try {
        payloads.push(JSON.parse(joined));
      } catch {
        // Ignore non-JSON SSE keepalive or comment frames.
      }
    };

    for (const rawLine of trimmed.split(LINE_SPLIT_PATTERN)) {
      if (rawLine === '') {
        flushEvent();
        continue;
      }
      if (rawLine.startsWith('data:')) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    flushEvent();
  } else {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        payloads.push(...parsed);
      } else {
        payloads.push(parsed);
      }
    } catch {
      return [];
    }
  }

  const outputs: IDesktopCliAgentMcpOutput[] = [];
  const seenKeys = new Set<string>();

  for (const payload of payloads) {
    if (!isRecord(payload) || !isRecord(payload.result)) {
      continue;
    }
    const idKey =
      typeof payload.id === 'string' || typeof payload.id === 'number'
        ? String(payload.id)
        : null;
    const toolName =
      (idKey ? toolNamesByRequestId.get(idKey) : undefined) ?? 'genfeed';

    for (const output of extractMcpOutputsFromToolResult(
      toolName,
      payload.result,
    )) {
      const key = buildMcpOutputKey(output);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        outputs.push(output);
      }
    }
  }

  return outputs;
}

/**
 * Inspects an outgoing JSON-RPC MCP request body and maps JSON-RPC request IDs
 * to their invoked `tools/call` tool names so response interception can label
 * outputs accurately.
 */
export function indexMcpToolCallRequests(
  requestBodyText: string,
): Map<string, string> {
  const result = new Map<string, string>();
  const trimmed = requestBodyText.trim();
  if (!trimmed) {
    return result;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return result;
  }

  const messages = Array.isArray(parsed) ? parsed : [parsed];
  for (const message of messages) {
    if (
      !isRecord(message) ||
      message.method !== 'tools/call' ||
      !isRecord(message.params)
    ) {
      continue;
    }
    const id =
      typeof message.id === 'string' || typeof message.id === 'number'
        ? String(message.id)
        : null;
    const toolName =
      typeof message.params.name === 'string' ? message.params.name.trim() : '';
    if (id && toolName) {
      result.set(id, stripGenfeedMcpToolPrefix(toolName));
    }
  }

  return result;
}
