import { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import { DiscordChatTransport } from '@api/services/bot-gateway/chat/discord-chat.transport';
import type { DiscordChatAnswer } from '@api/services/bot-gateway/services/discord-chat-interactions.types';
import { BotResponseType } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const EPHEMERAL_FLAG = 64;
const FAILED =
  'Something went wrong, and Genfeed did not get your message. Please send it again.';

/**
 * A person writing to the Genfeed agent with `/genfeed`, or pressing one of
 * its buttons. Discord waits 3 seconds for the first answer and never sends
 * an interaction again, so the work starts once that answer is sent.
 */
@Traced()
@Injectable()
export class DiscordChatInteractionsService {
  constructor(
    private readonly botChat: BotChatService,
    private readonly chat: DiscordChatTransport,
    private readonly logger: LoggerService,
  ) {}

  /** Null for an interaction the chat does not handle. */
  async answer(interaction: unknown): Promise<DiscordChatAnswer | null> {
    const press = this.chat.readPress(interaction);
    if (press) {
      await this.chat.rememberInteraction(interaction);
      return {
        afterReply: () => this.botChat.handlePress(press),
        reply: { type: BotResponseType.DEFERRED_UPDATE_MESSAGE },
      };
    }
    const message = this.chat.readMessage(interaction);
    if (!message) return null;
    const context = await this.chat.rememberInteraction(interaction);
    return {
      afterReply: async () => {
        try {
          await this.botChat.handleMessage(message);
        } catch (error: unknown) {
          this.logger.error('A Discord message did not reach the agent', {
            error,
            service: DiscordChatInteractionsService.name,
          });
          await this.chat
            .sendText(message.remoteUserId, FAILED)
            .catch(() => undefined);
        }
      },
      reply: {
        ...(context?.isPrivate !== false
          ? { data: { flags: EPHEMERAL_FLAG } }
          : {}),
        type: BotResponseType.DEFERRED_CHANNEL_MESSAGE,
      },
    };
  }
}
