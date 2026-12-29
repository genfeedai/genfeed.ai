import {
  DISCORD_CHAT_COMMANDS,
  DiscordChatCommandsService,
} from '@api/services/bot-gateway/services/discord-chat-commands.service';
import type { DiscordBotApiService } from '@api/services/integrations/discord/services/discord-bot-api.service';
import type { DiscordCommand } from '@api/services/integrations/discord/services/discord-bot-api.types';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it } from 'vitest';

const CONFIGURED: Record<string, string> = {
  DISCORD_BOT_TOKEN: 'bot-token',
  DISCORD_CLIENT_ID: '1100',
  DISCORD_CLIENT_SECRET: 'client-secret',
  DISCORD_PUBLIC_KEY: 'public-key',
};

/** The saving runs after startup, on faked calls that each settle at once. */
const saving = () => new Promise((resolve) => setImmediate(resolve));

/** Discord as it lists commands: in its own order, with its own fields. */
function asListed(command: DiscordCommand): DiscordCommand {
  return {
    ...command,
    contexts: [...(command.contexts ?? [])].reverse(),
    id: `id-${command.name}`,
  };
}

function setup(listed: DiscordCommand[], settings = CONFIGURED) {
  const saved: string[] = [];
  const logger = createMockLogger();
  let state: 'up' | 'down' | 'hanging' = 'up';
  const discordApi = {
    listCommands: async () => {
      if (state === 'down') throw new Error('Discord is down');
      if (state === 'hanging') return new Promise<DiscordCommand[]>(() => {});
      return listed;
    },
    saveCommand: async (command: DiscordCommand) => {
      saved.push(command.name);
    },
  };
  const service = new DiscordChatCommandsService(
    asConfigService({ get: (key: string) => settings[key] }),
    discordApi as unknown as DiscordBotApiService,
    logger,
  );
  return {
    goDown: () => {
      state = 'down';
    },
    hang: () => {
      state = 'hanging';
    },
    logger,
    saved,
    service,
  };
}

describe('DiscordChatCommandsService', () => {
  it('adds the chat commands the app does not have yet', async () => {
    const { saved, service } = setup([
      { description: 'Something of the app’s own', name: 'status' },
    ]);

    service.onApplicationBootstrap();
    await saving();

    expect(saved).toEqual(['genfeed', 'unlink']);
  });

  it('sends nothing when the commands are already there', async () => {
    const { saved, service } = setup(DISCORD_CHAT_COMMANDS.map(asListed));

    service.onApplicationBootstrap();
    await saving();

    expect(saved).toEqual([]);
  });

  it('replaces only a command that changed', async () => {
    const [genfeed, unlink] = DISCORD_CHAT_COMMANDS.map(asListed);
    const { saved, service } = setup([
      { ...genfeed, description: 'An older description' },
      unlink,
    ]);

    service.onApplicationBootstrap();
    await saving();

    expect(saved).toEqual(['genfeed']);
  });

  it.each(Object.keys(CONFIGURED))(
    'stays off while %s is missing',
    async (missing) => {
      const { [missing]: _, ...settings } = CONFIGURED;
      const { saved, service } = setup([], settings);

      service.onApplicationBootstrap();
      await saving();

      expect(saved).toEqual([]);
    },
  );

  it('does not hold up the API start while Discord does not answer', () => {
    const { hang, service } = setup([]);
    hang();

    expect(service.onApplicationBootstrap()).toBeUndefined();
  });

  it('lets the API start when Discord cannot be reached', async () => {
    const { goDown, logger, saved, service } = setup([]);
    goDown();

    service.onApplicationBootstrap();
    await saving();

    expect(saved).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      'The Discord chat commands could not be saved',
      expect.objectContaining({ service: 'DiscordChatCommandsService' }),
    );
  });
});
