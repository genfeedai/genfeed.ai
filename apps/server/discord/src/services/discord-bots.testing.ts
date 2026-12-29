import { DiscordBotManager } from '@discord/services/discord-bot-manager.service';
import { discord } from '@discord/services/discord-server.testing';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import { type BotApi, createBotApi } from '@libs/utils/http/bot-api.mock';

export const BOT_TOKEN = 'discord-secret';
export const USER_ID = 'ada';
export const CHANNEL_ID = 'studio';

export function storedIntegration(
  overrides: Partial<BotApi['integrations'][number]> = {},
) {
  return {
    botToken: BOT_TOKEN,
    config: { allowedUserIds: [USER_ID] },
    id: 'discord-1',
    organizationId: 'org-1',
    platform: 'DISCORD',
    status: 'ACTIVE',
    ...overrides,
  };
}

/** The real manager and its real API clients, next to an API in memory. */
export function createDiscordBots() {
  const api = createBotApi();
  const logger = createMockLogger();
  const manager = new DiscordBotManager(
    asConfigService(api.config),
    api.http,
    api.redis as unknown as RedisService,
    logger,
  );
  return { api, logger, manager };
}

/** Someone using a bot in a channel. Every action returns what was posted. */
export function createDiscordUser({
  channelId = CHANNEL_ID,
  id = USER_ID,
  isBot = false,
}: {
  channelId?: string;
  id?: string;
  isBot?: boolean;
} = {}) {
  const person = { channelId, id, isBot };
  const shown = () =>
    discord.messages.filter((message) => message.channelId === channelId);
  const act = async (action: () => Promise<void>) => {
    const before = shown().length;
    await action();
    return shown().slice(before);
  };
  const pressRaw = (customId: string) =>
    act(() => discord.client(BOT_TOKEN).pressButton(person, customId));

  return {
    /** Everything the channel shows so far. */
    shown,
    command: (name: string) =>
      act(() => discord.client(BOT_TOKEN).runCommand(person, name)),
    /** Press the most recent button with this label. */
    press: (label: string) => {
      const button = shown()
        .flatMap(({ buttons }) => buttons)
        .filter((entry) => entry.label === label)
        .at(-1);
      if (!button) throw new Error(`No button ${label}`);
      return pressRaw(button.custom_id);
    },
    pressRaw,
    say: (content: string) =>
      act(() => discord.client(BOT_TOKEN).receiveMessage(person, { content })),
    upload: (...attachments: string[]) =>
      act(() =>
        discord.client(BOT_TOKEN).receiveMessage(person, { attachments }),
      ),
  };
}
