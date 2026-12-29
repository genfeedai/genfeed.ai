import type { BotChatAddress } from '@api/services/bot-gateway/chat/bot-chat.types';
import { CredentialPlatform } from '@genfeedai/contracts';

const PREFIX = 'bot-chat';
/** How every request id that came from a chat app begins. */
export const BOT_CHAT_REQUEST_ID_START = `${PREFIX}:`;
const PLATFORMS: ReadonlySet<string> = new Set(
  Object.values(CredentialPlatform),
);

function isPlatform(value: string): value is CredentialPlatform {
  return PLATFORMS.has(value);
}

/**
 * Names the turn one chat message or button press starts. A second delivery
 * builds the same id, and the run keeps it, so its reply finds the chat again.
 */
export function buildBotChatRequestId(
  address: BotChatAddress,
  sourceId: string,
): string {
  return [
    PREFIX,
    address.platform,
    encodeURIComponent(address.remoteUserId),
    encodeURIComponent(sourceId),
  ].join(':');
}

/**
 * The chat a run was started from, or null for every other run. The id can be
 * supplied by a client, so a reader must still check the chat account's link.
 */
export function parseBotChatRequestId(value: unknown): BotChatAddress | null {
  if (typeof value !== 'string') return null;
  const [prefix, platform, remoteUserId, sourceId, ...rest] = value.split(':');
  if (
    prefix !== PREFIX ||
    !platform ||
    !isPlatform(platform) ||
    !remoteUserId ||
    !sourceId ||
    rest.length > 0
  ) {
    return null;
  }
  try {
    return { platform, remoteUserId: decodeURIComponent(remoteUserId) };
  } catch {
    return null;
  }
}
