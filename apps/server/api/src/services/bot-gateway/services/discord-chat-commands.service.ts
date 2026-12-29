import {
  DISCORD_CHAT_COMMAND,
  DISCORD_CHAT_COMMAND_OPTION,
} from '@api/services/bot-gateway/chat/discord-chat.transport';
import { DiscordBotApiService } from '@api/services/integrations/discord/services/discord-bot-api.service';
import type { DiscordCommand } from '@api/services/integrations/discord/services/discord-bot-api.types';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';

const SLASH_COMMAND = 1;
const STRING_OPTION = 3;
/** A server, the app's direct messages, and other private chats. */
const EVERY_CONTEXT = [0, 1, 2];
/** Added to a server, and added by a person to their own account. */
const EVERY_INSTALL = [0, 1];
/** Discord is off unless every one of these is set. */
const DISCORD_SETTINGS = [
  'DISCORD_BOT_TOKEN',
  'DISCORD_CLIENT_ID',
  'DISCORD_CLIENT_SECRET',
  'DISCORD_PUBLIC_KEY',
] as const;

export const DISCORD_CHAT_COMMANDS: DiscordCommand[] = [
  {
    contexts: EVERY_CONTEXT,
    description: 'Ask the Genfeed agent to make or publish content',
    integration_types: EVERY_INSTALL,
    name: DISCORD_CHAT_COMMAND,
    options: [
      {
        description: 'What Genfeed should do',
        name: DISCORD_CHAT_COMMAND_OPTION,
        required: true,
        type: STRING_OPTION,
      },
    ],
    type: SLASH_COMMAND,
  },
  {
    contexts: EVERY_CONTEXT,
    description: 'Disconnect this Discord account from Genfeed',
    integration_types: EVERY_INSTALL,
    name: 'unlink',
    type: SLASH_COMMAND,
  },
];

function shapeOf(command: DiscordCommand): string {
  return JSON.stringify([
    command.description,
    [...(command.contexts ?? [])].sort(),
    [...(command.integration_types ?? [])].sort(),
    (command.options ?? []).map((option) => [
      option.description,
      option.name,
      option.required === true,
      option.type,
    ]),
  ]);
}

/**
 * Adds the chat's commands to Genfeed's Discord app when the API starts.
 * Only a missing or changed command is sent, one at a time, so the app's other
 * commands stay and the daily limit on creating commands is not reached.
 * Saving by name replaces a command, so API instances starting together agree.
 * The API does not wait for Discord to start.
 */
@Traced()
@Injectable()
export class DiscordChatCommandsService implements OnApplicationBootstrap {
  constructor(
    private readonly configService: ConfigService,
    private readonly discordApi: DiscordBotApiService,
    private readonly logger: LoggerService,
  ) {}

  onApplicationBootstrap(): void {
    if (DISCORD_SETTINGS.some((key) => !this.configService.get(key))) return;
    void this.saveCommands();
  }

  private async saveCommands(): Promise<void> {
    try {
      const saved = new Map(
        (await this.discordApi.listCommands()).map((command) => [
          command.name,
          shapeOf(command),
        ]),
      );
      for (const command of DISCORD_CHAT_COMMANDS) {
        if (saved.get(command.name) !== shapeOf(command)) {
          await this.discordApi.saveCommand(command);
        }
      }
    } catch (error: unknown) {
      // The API serves everything else; the next start tries again.
      this.logger.error('The Discord chat commands could not be saved', {
        error,
        service: DiscordChatCommandsService.name,
      });
    }
  }
}
