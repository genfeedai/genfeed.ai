import type {
  BotChatMessage,
  BotChatNotice,
  BotChatPress,
  BotChatTextOptions,
  BotChatTransport,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import { writeButtonTitles } from '@api/services/bot-gateway/chat/bot-chat-button-titles.util';
import { splitChatText } from '@api/services/bot-gateway/chat/bot-chat-text.util';
import { readMessengerInbound } from '@api/services/bot-gateway/messenger-inbound.util';
import { MessengerBotApiService } from '@api/services/integrations/facebook/services/messenger-bot-api.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MAX_TEXT_LENGTH = 2000;
const MAX_BUTTONS_PER_MESSAGE = 3;

/** A Messenger chat with Genfeed's own Facebook Page. */
@Traced()
@Injectable()
export class MessengerChatTransport implements BotChatTransport {
  readonly platform = CredentialPlatform.FACEBOOK;

  constructor(private readonly messenger: MessengerBotApiService) {}

  /** A new message to the agent, or null for a command or a button press. */
  readMessage(event: unknown): BotChatMessage | null {
    const inbound = readMessengerInbound(event);
    if (inbound?.kind !== 'message') return null;
    return {
      messageId: inbound.eventId,
      platform: this.platform,
      remoteLabel: inbound.remoteLabel,
      remoteUserId: inbound.remoteUserId,
      text: inbound.text,
    };
  }

  readPress(event: unknown): BotChatPress | null {
    const inbound = readMessengerInbound(event);
    if (inbound?.kind !== 'press') return null;
    return {
      data: inbound.text,
      platform: this.platform,
      pressId: inbound.eventId,
      remoteUserId: inbound.remoteUserId,
    };
  }

  /**
   * The text goes out first and the buttons after it, because a message with
   * buttons holds far less text.
   */
  async sendText(
    remoteUserId: string,
    text: string,
    options: BotChatTextOptions = {},
  ): Promise<void> {
    const { buttons, choices } = writeButtonTitles(options.buttons ?? []);
    const { link } = options;
    const message = [text, choices, link && `${link.label}: ${link.url}`]
      .filter(Boolean)
      .join('\n\n');
    for (const part of splitChatText(message, MAX_TEXT_LENGTH)) {
      await this.messenger.sendText(remoteUserId, part);
    }
    for (let at = 0; at < buttons.length; at += MAX_BUTTONS_PER_MESSAGE) {
      await this.messenger.sendButtons(
        remoteUserId,
        'Choose an answer:',
        buttons
          .slice(at, at + MAX_BUTTONS_PER_MESSAGE)
          .map(({ data, label }) => ({ payload: data, title: label })),
      );
    }
  }

  /** Messenger files have no caption, so it follows as a message. */
  async sendMedia(
    remoteUserId: string,
    media: { caption?: string; kind: 'photo' | 'video'; url: string },
  ): Promise<void> {
    await this.messenger.sendAttachment(
      remoteUserId,
      media.kind === 'photo' ? 'image' : 'video',
      media.url,
    );
    if (media.caption) await this.sendText(remoteUserId, media.caption);
  }

  async showTyping(remoteUserId: string): Promise<void> {
    await this.messenger.sendTyping(remoteUserId);
  }

  /** Messenger shows the press itself, and has no notice to add to it. */
  async acknowledgePress(
    press: BotChatPress,
    notice?: BotChatNotice,
  ): Promise<void> {
    if (notice?.isOnlyReply) {
      await this.sendText(press.remoteUserId, notice.text);
    }
  }

  /** A sent message cannot change: a used button answers that it is used. */
  async removeButtons(): Promise<void> {}
}
