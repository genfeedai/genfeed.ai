import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type { IDesktopCliAgentMcpOutput } from '@genfeedai/contracts/desktop';
import { GENFEED_MCP_SERVER_NAME } from '../cli-agent-runtime.constants';

const GENFEED_MCP_TOOL_PREFIX = `mcp__${GENFEED_MCP_SERVER_NAME}__`;
const SAFE_OUTPUT_URL_PATTERN = /^(?:https?:\/\/|\/)/i;
const VIDEO_URL_PATTERN = /\.(?:mp4|mov|webm)(?:[?#]|$)/i;
const AUDIO_URL_PATTERN = /\.(?:mp3|wav|m4a|ogg)(?:[?#]|$)/i;

export function stripMcpToolPrefix(name: string): string {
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

/**
 * Intercepts structured media and draft/post artifacts returned by completed
 * Genfeed MCP tools so local ACP turns render rich cards in the Outputs stage.
 */
export function extractMcpOutputsFromToolResult(
  toolName: string,
  rawOutput: unknown,
): IDesktopCliAgentMcpOutput[] {
  const normalizedName = stripMcpToolPrefix(toolName);
  const parsed = parseJsonIfString(rawOutput);
  const record = isRecord(parsed)
    ? isRecord(parsed.data)
      ? parsed.data
      : parsed
    : null;
  if (!record) {
    return [];
  }

  const outputs: IDesktopCliAgentMcpOutput[] = [];
  const seenUrls = new Set<string>();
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

  return outputs;
}
