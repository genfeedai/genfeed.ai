import type { BotChatTransport } from '@api/services/bot-gateway/chat/bot-chat.types';
import { DiscordChatTransport } from '@api/services/bot-gateway/chat/discord-chat.transport';
import { MessengerChatTransport } from '@api/services/bot-gateway/chat/messenger-chat.transport';
import { SlackChatTransport } from '@api/services/bot-gateway/chat/slack-chat.transport';
import { TelegramChatTransport } from '@api/services/bot-gateway/chat/telegram-chat.transport';
import { WhatsappChatTransport } from '@api/services/bot-gateway/chat/whatsapp-chat.transport';
import type { CredentialPlatform } from '@genfeedai/contracts';
import { Injectable } from '@nestjs/common';

/** The chat apps a person can talk to the agent in. */
@Injectable()
export class BotChatTransportsService {
  private readonly transports: ReadonlyMap<
    CredentialPlatform,
    BotChatTransport
  >;

  constructor(
    discord: DiscordChatTransport,
    messenger: MessengerChatTransport,
    slack: SlackChatTransport,
    telegram: TelegramChatTransport,
    whatsapp: WhatsappChatTransport,
  ) {
    this.transports = new Map<CredentialPlatform, BotChatTransport>([
      [discord.platform, discord],
      [messenger.platform, messenger],
      [slack.platform, slack],
      [telegram.platform, telegram],
      [whatsapp.platform, whatsapp],
    ]);
  }

  get(platform: CredentialPlatform): BotChatTransport | undefined {
    return this.transports.get(platform);
  }
}
