import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import { type BotApi, createBotApi } from '@libs/utils/http/bot-api.mock';
import { SlackBotManager } from '@slack/services/slack-bot-manager.service';
import { slack } from '@slack/services/slack-workspace.testing';

export const BOT_TOKEN = 'xoxb-secret';
export const USER_ID = 'U-ada';

export function storedIntegration(
  overrides: Partial<BotApi['integrations'][number]> = {},
) {
  return {
    botToken: BOT_TOKEN,
    config: { allowedUserIds: [USER_ID], appToken: 'xapp-secret' },
    id: 'slack-1',
    organizationId: 'org-1',
    platform: 'SLACK',
    status: 'ACTIVE',
    ...overrides,
  };
}

/** The real manager and its real API clients, next to an API in memory. */
export function createSlackBots(options?: { apiKey?: string }) {
  const api = createBotApi(options);
  const logger = createMockLogger();
  const manager = new SlackBotManager(
    asConfigService(api.config),
    api.http,
    api.redis as unknown as RedisService,
    logger,
  );
  return { api, logger, manager };
}

/** Someone using a bot in Slack. Every action returns the bot's answers. */
export function createSlackUser({
  id = USER_ID,
  token = BOT_TOKEN,
}: {
  id?: string;
  token?: string;
} = {}) {
  const channel = 'C-studio';
  const shown = () =>
    slack.messages.filter(
      (message) => message.token === token && message.user === id,
    );
  const buttons = () =>
    shown()
      .flatMap(({ blocks }) => blocks)
      .flatMap(({ accessory, elements }) => [
        ...(accessory ? [accessory] : []),
        ...(elements ?? []),
      ]);
  const act = async (action: () => Promise<void>) => {
    const before = shown().length;
    await action();
    return shown().slice(before);
  };

  return {
    buttons,
    shown,
    /** Click the most recent button with this label or action. */
    click: (label: string) => {
      const button = buttons()
        .filter(
          ({ action_id, text }) => text.text === label || action_id === label,
        )
        .at(-1);
      if (!button) throw new Error(`No button ${label}`);
      return act(() => slack.app(token).click(id, button));
    },
    command: (name: string) => act(() => slack.app(token).runCommand(id, name)),
    say: (text?: string) =>
      act(() => slack.app(token).receiveMessage(channel, { text, user: id })),
    shareFile: (name: string, file: object = {}, target = channel) => {
      slack.files.set(name, {
        url_private: `https://files.slack.test/${name}`,
        user: id,
        ...file,
      });
      return act(() => slack.app(token).receiveFile(id, target, name));
    },
  };
}
