import { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import { SlackChatTransport } from '@api/services/bot-gateway/chat/slack-chat.transport';
import type { SlackChatAnswer } from '@api/services/bot-gateway/services/slack-chat-events.types';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const FAILED =
  'Something went wrong, and Genfeed did not get your message. Please send it again.';

/**
 * A person writing to the Genfeed agent in Slack, or pressing one of its
 * buttons. Slack waits 3 seconds for a 200 and then sends the event again,
 * so the work starts once that answer is sent.
 */
@Traced()
@Injectable()
export class SlackChatEventsService {
  constructor(
    private readonly botChat: BotChatService,
    private readonly chat: SlackChatTransport,
    private readonly logger: LoggerService,
  ) {}

  /** Null for an event or a press the chat does not handle. */
  async answer(body: unknown): Promise<SlackChatAnswer | null> {
    const press = this.chat.readPress(body);
    if (press) {
      await this.chat.rememberPress(body);
      return { afterReply: () => this.botChat.handlePress(press) };
    }
    const message = this.chat.readMessage(body);
    if (!message) return null;
    const mention = this.chat.readMention(body);
    return {
      afterReply: async () => {
        if (mention) await this.chat.pointToDirectMessages(mention);
        try {
          await this.botChat.handleMessage(message);
        } catch (error: unknown) {
          this.logger.error('A Slack message did not reach the agent', {
            error,
            service: SlackChatEventsService.name,
          });
          await this.chat
            .sendText(message.remoteUserId, FAILED)
            .catch(() => undefined);
        }
      },
    };
  }
}
