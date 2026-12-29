import { truncateByCodePoint } from '@api/helpers/utils/provider-text/provider-text.util';
import type {
  BotChatMessage,
  BotChatNotice,
  BotChatPress,
  BotChatTextOptions,
  BotChatTransport,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import { splitChatText } from '@api/services/bot-gateway/chat/bot-chat-text.util';
import { telegramSenderLabel } from '@api/services/bot-gateway/telegram-sender-label.util';
import type {
  TelegramUpdate,
  TelegramUpdateMessage,
} from '@api/services/bot-gateway/telegram-update.types';
import {
  TelegramApiError,
  TelegramBotApiService,
  type TelegramChatButton,
} from '@api/services/integrations/telegram/services/telegram-bot-api.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

const MAX_TEXT_LENGTH = 4096;
const MAX_CAPTION_LENGTH = 1024;
const MAX_NOTICE_LENGTH = 200;
const MAX_RETRY_WAIT_MS = 5000;

function hasMedia(message: TelegramUpdateMessage): boolean {
  return [
    message.audio,
    message.document,
    message.photo,
    message.video,
    message.video_note,
    message.voice,
  ].some(Boolean);
}

/** A private Telegram chat with the bot: reads its updates, answers in it. */
@Traced()
@Injectable()
export class TelegramChatTransport implements BotChatTransport {
  readonly platform = CredentialPlatform.TELEGRAM;

  constructor(
    private readonly configService: ConfigService,
    private readonly telegramApi: TelegramBotApiService,
  ) {}

  /**
   * A new message to the agent, or null for anything else: a group, an edit,
   * a command, or a notice Telegram writes itself.
   */
  readMessage(body: unknown): BotChatMessage | null {
    const message = (body as TelegramUpdate)?.message;
    if (
      message?.chat?.type !== 'private' ||
      !message.from?.id ||
      !message.message_id
    ) {
      return null;
    }
    const text = message.text?.trim() ?? '';
    if (text.startsWith('/') || (!text && !hasMedia(message))) return null;
    return {
      messageId: String(message.message_id),
      platform: this.platform,
      remoteLabel: telegramSenderLabel(message.from),
      remoteUserId: String(message.from.id),
      text,
    };
  }

  readPress(body: unknown): BotChatPress | null {
    const press = (body as TelegramUpdate)?.callback_query;
    if (!press?.id || !press.from?.id) return null;
    const messageId = press.message?.message_id;
    return {
      data: press.data ?? '',
      ...(messageId ? { messageId: String(messageId) } : {}),
      platform: this.platform,
      pressId: press.id,
      remoteUserId: String(press.from.id),
    };
  }

  async sendText(
    remoteUserId: string,
    text: string,
    options: BotChatTextOptions = {},
  ): Promise<void> {
    const buttons: TelegramChatButton[] = [
      ...(options.buttons ?? []).map(({ data, label }) => ({
        callbackData: data,
        label,
      })),
      ...(options.link ? [options.link] : []),
    ];
    const parts = splitChatText(text, MAX_TEXT_LENGTH);
    for (const [index, part] of parts.entries()) {
      const isLast = index === parts.length - 1;
      await this.withRetry((botToken) =>
        this.telegramApi.sendChatText(botToken, {
          ...(isLast && buttons.length > 0 ? { buttons } : {}),
          chatId: remoteUserId,
          text: part,
        }),
      );
    }
  }

  async sendMedia(
    remoteUserId: string,
    media: { caption?: string; kind: 'photo' | 'video'; url: string },
  ): Promise<void> {
    await this.withRetry((botToken) =>
      this.telegramApi.sendChatMedia(botToken, {
        ...(media.caption
          ? { caption: truncateByCodePoint(media.caption, MAX_CAPTION_LENGTH) }
          : {}),
        chatId: remoteUserId,
        kind: media.kind,
        mediaUrl: media.url,
      }),
    );
  }

  async showTyping(remoteUserId: string): Promise<void> {
    await this.telegramApi.sendTyping(this.botToken(), remoteUserId);
  }

  async acknowledgePress(
    press: BotChatPress,
    notice?: BotChatNotice,
  ): Promise<void> {
    await this.telegramApi.answerCallbackQuery(this.botToken(), {
      callbackQueryId: press.pressId,
      ...(notice
        ? { text: truncateByCodePoint(notice.text, MAX_NOTICE_LENGTH) }
        : {}),
    });
  }

  async removeButtons(press: BotChatPress): Promise<void> {
    if (!press.messageId) return;
    await this.telegramApi.removeButtons(this.botToken(), {
      chatId: press.remoteUserId,
      messageId: press.messageId,
    });
  }

  /** Nothing sends a reply a second time, so a passing failure gets one retry. */
  private async withRetry(
    send: (botToken: string) => Promise<void>,
  ): Promise<void> {
    const botToken = this.botToken();
    try {
      await send(botToken);
    } catch (error: unknown) {
      if (!(error instanceof TelegramApiError) || !error.isRetryable) {
        throw error;
      }
      const waitMs = Math.min(error.retryAfterMs ?? 1000, MAX_RETRY_WAIT_MS);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      await send(botToken);
    }
  }

  private botToken(): string {
    const botToken = this.configService.get('TELEGRAM_BOT_TOKEN');
    if (!botToken) {
      throw new ServiceUnavailableException('TELEGRAM_BOT_TOKEN is not set');
    }
    return botToken;
  }
}
