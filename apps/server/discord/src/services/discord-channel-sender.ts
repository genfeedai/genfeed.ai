import type { DiscordSendResult } from '@genfeedai/integrations';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { BaseGuildTextChannel, type Client } from 'discord.js';

interface ChannelSenderLogger {
  error(...args: unknown[]): void;
  log(...args: unknown[]): void;
  warn(...args: unknown[]): void;
}

interface DiscordChannelMessage {
  channelId: string;
  message: string;
  orgId: string;
  requestId: string;
}

/** Discord accepts a nonce of at most 25 characters. */
const MAX_NONCE_LENGTH = 25;

/**
 * A 4xx answer means Discord refused the message. Anything else (a timeout, a
 * dropped connection, a 5xx) can happen after Discord already posted it.
 */
function isRefusedByDiscord(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
}

/**
 * Send a message through an already-running Discord bot client, and say
 * whether Discord posted it. `failed` always means nothing was posted.
 */
export async function sendDiscordChannelMessage(
  client: Client,
  { channelId, message, orgId, requestId }: DiscordChannelMessage,
  logger: ChannelSenderLogger,
): Promise<DiscordSendResult> {
  const target = `channel ${channelId} for orgId: ${orgId}`;

  let channel: Awaited<ReturnType<Client['channels']['fetch']>>;
  try {
    channel = await client.channels.fetch(channelId);
  } catch (error) {
    logger.error(`[DiscordBotManager] Failed to open ${target}`, error);
    return { reason: getErrorMessage(error), status: 'failed' };
  }

  if (!channel || !(channel instanceof BaseGuildTextChannel)) {
    const reason = `Channel ${channelId} not found or not a text channel`;
    logger.warn(`[DiscordBotManager] ${reason} for orgId: ${orgId}`);
    return { reason, status: 'failed' };
  }

  try {
    // discord.js retries a timed-out request by itself. The enforced nonce
    // makes Discord return the first message instead of posting a second one.
    const sent = await channel.send({
      content: message,
      enforceNonce: true,
      nonce: requestId.replaceAll('-', '').slice(0, MAX_NONCE_LENGTH),
    });
    logger.log(`[DiscordBotManager] Message sent to ${target}`);
    return {
      messageUrl: `https://discord.com/channels/${channel.guildId}/${channelId}/${sent.id}`,
      status: 'delivered',
    };
  } catch (error) {
    logger.error(
      `[DiscordBotManager] Failed to send message to ${target}`,
      error,
    );
    return {
      reason: getErrorMessage(error),
      status: isRefusedByDiscord(error) ? 'failed' : 'unknown',
    };
  }
}
