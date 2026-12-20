import type { BotChatTransport } from '@api/services/bot-gateway/chat/bot-chat.types';
import { MessengerChatTransport } from '@api/services/bot-gateway/chat/messenger-chat.transport';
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
    messenger: MessengerChatTransport,
    telegram: TelegramChatTransport,
    whatsapp: WhatsappChatTransport,
  ) {
    this.transports = new Map<CredentialPlatform, BotChatTransport>([
      [messenger.platform, messenger],
      [telegram.platform, telegram],
      [whatsapp.platform, whatsapp],
    ]);
  }

  get(platform: CredentialPlatform): BotChatTransport | undefined {
    return this.transports.get(platform);
  }
}
