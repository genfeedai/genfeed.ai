import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import { type BotApi, createBotApi } from '@libs/utils/http/bot-api.mock';
import { TelegramBotManager } from '@telegram/services/telegram-bot-manager.service';
import { telegram } from '@telegram/services/telegram-chat.testing';

export const BOT_TOKEN = '1001:bot-secret';
export const USER_ID = 123456;
export const CHAT_ID = 4242;

export function storedIntegration(
  overrides: Partial<BotApi['integrations'][number]> = {},
) {
  return {
    botToken: BOT_TOKEN,
    config: { allowedUserIds: [String(USER_ID)] },
    id: 'telegram-1',
    organizationId: 'org-1',
    platform: 'TELEGRAM',
    status: 'ACTIVE',
    ...overrides,
  };
}

/** The real manager and its real API clients, next to an API in memory. */
export function createTelegramBots(options?: { apiKey?: string }) {
  const api = createBotApi(options);
  const logger = createMockLogger();
  const manager = new TelegramBotManager(
    asConfigService(api.config),
    api.http,
    api.redis as unknown as RedisService,
    logger,
  );
  return { api, logger, manager };
}

/** Someone chatting with a bot. Every action returns the bot's answers to it. */
export function createChatUser({
  chatId = CHAT_ID,
  token = BOT_TOKEN,
  userId = USER_ID,
}: {
  chatId?: number;
  token?: string;
  userId?: number;
} = {}) {
  const shown = () =>
    telegram.messages.filter(
      (message) => message.token === token && message.chatId === String(chatId),
    );
  const act = async (content: Parameters<typeof telegram.deliver>[2]) => {
    const before = shown().length;
    await telegram.deliver(token, { chatId, userId }, content);
    return shown().slice(before);
  };

  return {
    /** Everything the chat was shown so far. */
    shown,
    /** Press the most recent button with this label. */
    press: (label: string) => {
      const button = shown()
        .flatMap(({ buttons }) => buttons)
        .filter((entry) => entry.label === label)
        .at(-1);
      if (!button) throw new Error(`No button ${label}`);
      return act({ pressed: button.data });
    },
    pressRaw: (data: string) => act({ pressed: data }),
    say: (text: string) => act({ text }),
    sendPhoto: (...sizes: string[]) => act({ photo: sizes }),
  };
}
