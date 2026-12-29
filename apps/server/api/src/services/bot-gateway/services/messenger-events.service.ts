import { MessengerBotAdapter } from '@api/services/bot-gateway/adapters/messenger-bot.adapter';
import { sendBotCommandReply } from '@api/services/bot-gateway/bot-command-reply.util';
import { BotGatewayService } from '@api/services/bot-gateway/bot-gateway.service';
import { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import { MessengerChatTransport } from '@api/services/bot-gateway/chat/messenger-chat.transport';
import { readMessengerInbound } from '@api/services/bot-gateway/messenger-inbound.util';
import { CacheService } from '@api/services/cache/cache.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { readRecordOrUndefined } from '@genfeedai/utils/data/extract.util';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Longer than Meta keeps sending an event that was not answered. */
const COMMAND_CLAIM_TTL_SECONDS = 24 * 60 * 60;

/**
 * Answers the people who write to Genfeed's own Facebook Page. Every Page that
 * a brand connected reports to the same webhook: those events are customer
 * messages for the social inbox, and this service leaves them alone.
 */
@Traced()
@Injectable()
export class MessengerEventsService {
  constructor(
    private readonly configService: ConfigService,
    private readonly botChat: BotChatService,
    private readonly botGateway: BotGatewayService,
    private readonly cacheService: CacheService,
    private readonly adapter: MessengerBotAdapter,
    private readonly chat: MessengerChatTransport,
  ) {}

  /**
   * Takes a webhook payload whose signature was checked. One event that fails
   * does not stop the others, and fails the delivery so Meta sends it again.
   */
  async handle(payload: unknown): Promise<void> {
    const failures: unknown[] = [];
    for (const event of this.readEvents(payload)) {
      try {
        await this.handleEvent(event);
      } catch (error: unknown) {
        failures.push(error);
      }
    }
    if (failures.length > 0) throw failures[0];
  }

  private readEvents(payload: unknown): unknown[] {
    const pageId = this.configService.get('MESSENGER_PAGE_ID');
    const body = readRecordOrUndefined(payload);
    if (!pageId || body?.object !== 'page' || !Array.isArray(body.entry)) {
      return [];
    }
    return body.entry.flatMap((rawEntry: unknown) => {
      const entry = readRecordOrUndefined(rawEntry);
      return entry?.id === pageId && Array.isArray(entry.messaging)
        ? entry.messaging
        : [];
    });
  }

  private async handleEvent(event: unknown): Promise<void> {
    const press = this.chat.readPress(event);
    const message = this.chat.readMessage(event);
    if (press) {
      await this.botChat.handlePress(press);
    } else if (message) {
      await this.botChat.handleMessage(message);
    } else {
      await this.handleCommand(event);
    }
  }

  /** Meta can deliver an event twice, and a command must run once. */
  private async handleCommand(event: unknown): Promise<void> {
    const inbound = readMessengerInbound(event);
    if (!inbound) return;
    const claim = `bot-chat:messenger:command:${inbound.eventId}`;
    if (
      (await this.cacheService.claimOnce(claim, COMMAND_CLAIM_TTL_SECONDS)) ===
      'duplicate'
    ) {
      return;
    }
    try {
      const response = await this.botGateway.handleInteraction(
        CredentialPlatform.FACEBOOK,
        event,
      );
      await sendBotCommandReply(this.adapter, inbound.remoteUserId, response);
    } catch (error: unknown) {
      await this.cacheService.del(claim);
      throw error;
    }
  }
}
