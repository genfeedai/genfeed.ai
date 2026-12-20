import type { BotChatTransport } from '@api/services/bot-gateway/chat/bot-chat.types';
import { TelegramChatTransport } from '@api/services/bot-gateway/chat/telegram-chat.transport';
import type { CredentialPlatform } from '@genfeedai/contracts';
import { Injectable } from '@nestjs/common';

/** The chat apps a person can talk to the agent in. */
@Injectable()
export class BotChatTransportsService {
  private readonly transports: ReadonlyMap<
    CredentialPlatform,
    BotChatTransport
  >;

  constructor(telegram: TelegramChatTransport) {
    this.transports = new Map([[telegram.platform, telegram]]);
  }

  get(platform: CredentialPlatform): BotChatTransport | undefined {
    return this.transports.get(platform);
  }
}
