import type {
  AgentChatMessage,
  AgentThread,
} from '@genfeedai/agent/models/agent-chat.model';
import { kindFromUrl } from '@genfeedai/agent/utils/extract-last-generated-asset.util';

const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;

export interface AgentThreadAsset {
  kind: 'audio' | 'image' | 'video';
  url: string;
}

const VIDEO_EXTENSION = /\.(mp4|mov|webm|m4v)(\?|#|$)/i;

/** Agrees with how the thread's last generated asset was classified. */
function kindOf(url: string, contentType?: string): AgentThreadAsset['kind'] {
  if (
    contentType === 'video' ||
    contentType === 'image' ||
    contentType === 'audio'
  ) {
    return contentType;
  }
  return VIDEO_EXTENSION.test(url) ? 'video' : kindFromUrl(url);
}

/**
 * What a thread produced: the media its assistant replies carry, then the
 * thread's latest generated asset, each once, in the order they were made.
 * Only http(s) URLs count, so nothing else can reach an image or link.
 */
export function collectThreadAssets(
  thread: Pick<AgentThread, 'lastGeneratedAssetUrl'>,
  messages: readonly Pick<AgentChatMessage, 'metadata' | 'role'>[],
): AgentThreadAsset[] {
  const assets = new Map<string, AgentThreadAsset>();
  const add = (url: string | null | undefined, contentType?: string) => {
    if (!url || assets.has(url) || !HTTP_PROTOCOL_PREFIX_PATTERN.test(url)) {
      return;
    }
    assets.set(url, { kind: kindOf(url, contentType), url });
  };

  for (const message of messages) {
    if (message.role === 'assistant') {
      add(message.metadata?.mediaUrl, message.metadata?.contentType);
    }
  }
  add(thread.lastGeneratedAssetUrl);

  return [...assets.values()];
}
