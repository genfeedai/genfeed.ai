import { DistributionContentType, ParseMode } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const TELEGRAM_API_BASE_URL = 'https://api.telegram.org';

interface TelegramApiResponse<TResult> {
  description?: string;
  error_code?: number;
  ok: boolean;
  parameters?: { retry_after?: number };
  result?: TResult;
}

interface TelegramMessage {
  message_id: number;
}

interface TelegramChatMember {
  /** `creator`, `administrator`, `member`, `restricted`, `left` or `kicked`. */
  status: string;
}

export interface TelegramSendInput {
  caption?: string;
  chatId: string;
  contentType: DistributionContentType;
  mediaUrl?: string;
  text?: string;
}

export interface TelegramEditInput {
  chatId: string;
  /** The message carries a photo or video, so its text is a caption. */
  hasMedia: boolean;
  messageId: string;
  text: string;
}

/** One button under a message: it either answers the bot or opens a page. */
export type TelegramChatButton =
  | { callbackData: string; label: string }
  | { label: string; url: string };

export interface TelegramChatTextInput {
  /** One button per row, so long labels stay readable on a phone. */
  buttons?: TelegramChatButton[];
  chatId: string;
  text: string;
}

export interface TelegramChatMediaInput {
  caption?: string;
  chatId: string;
  kind: 'photo' | 'video';
  mediaUrl: string;
}

/**
 * What a failed Bot API call means, read from the HTTP status the API
 * returned and its `parameters.retry_after`, never from the description text
 * (Telegram documents only that `error_code` may change).
 */
export type TelegramApiFailureKind =
  /** 401: the bot token is not valid (revoked or wrong). */
  | 'token_invalid'
  /** 403: the bot was removed from the chat or blocked. */
  | 'bot_removed'
  /** 429: flood control; `retryAfterMs` says how long to wait. */
  | 'rate_limited'
  /** 400 and other 4xx: Telegram refused this content or chat. */
  | 'rejected'
  /** 5xx or no answer: the message may or may not have been sent. */
  | 'unavailable';

/** Stable code the publish worker reads (`error.code`), per failure kind. */
const FAILURE_CODES: Record<TelegramApiFailureKind, string> = {
  bot_removed: 'channel_disconnected',
  rate_limited: 'rate_limited',
  rejected: 'content_rejected',
  token_invalid: 'channel_disconnected',
  unavailable: 'provider_unavailable',
};

export class TelegramApiError extends Error {
  readonly code: string;
  readonly isRetryable: boolean;

  constructor(
    message: string,
    readonly kind: TelegramApiFailureKind,
    readonly statusCode: number | undefined,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'TelegramApiError';
    this.code = FAILURE_CODES[kind];
    this.isRetryable = kind === 'rate_limited' || kind === 'unavailable';
  }
}

function classifyFailure(
  statusCode: number | undefined,
): TelegramApiFailureKind {
  if (statusCode === 401) return 'token_invalid';
  if (statusCode === 403) return 'bot_removed';
  if (statusCode === 429) return 'rate_limited';
  if (statusCode === undefined || statusCode >= 500) return 'unavailable';
  return 'rejected';
}

function toKeyboard(
  buttons: TelegramChatButton[],
): Array<Array<Record<string, string>>> {
  return buttons.map(
    (button): Array<Record<string, string>> => [
      'url' in button
        ? { text: button.label, url: button.url }
        : { callback_data: button.callbackData, text: button.label },
    ],
  );
}

/**
 * The one place that talks to the Telegram Bot API. The post pipeline
 * publisher, the one-off distribution path and the chats with a person all
 * send through it.
 */
@Traced()
@Injectable()
export class TelegramBotApiService {
  constructor(private readonly httpService: HttpService) {}

  async send(
    botToken: string,
    input: TelegramSendInput,
  ): Promise<{ messageId: string }> {
    const message = await this.sendMessage(botToken, input);
    return { messageId: String(message.message_id) };
  }

  /**
   * Replace the text of a message the bot sent: `editMessageText` for a text
   * message, `editMessageCaption` for a photo or video.
   */
  async edit(botToken: string, input: TelegramEditInput): Promise<void> {
    if (input.hasMedia) {
      await this.call<TelegramMessage>(botToken, 'editMessageCaption', {
        caption: input.text,
        chat_id: input.chatId,
        message_id: Number(input.messageId),
        parse_mode: ParseMode.HTML,
      });
      return;
    }
    await this.call<TelegramMessage>(botToken, 'editMessageText', {
      chat_id: input.chatId,
      message_id: Number(input.messageId),
      parse_mode: ParseMode.HTML,
      text: input.text,
    });
  }

  /** A person's standing in a group the bot is in. */
  getChatMember(
    botToken: string,
    input: { chatId: string; userId: string },
  ): Promise<TelegramChatMember> {
    return this.call<TelegramChatMember>(botToken, 'getChatMember', {
      chat_id: input.chatId,
      user_id: Number(input.userId),
    });
  }

  /**
   * Plain text in a conversation. No parse mode: what a person or a model
   * wrote is shown as it is, and can never break the message's markup.
   */
  async sendChatText(
    botToken: string,
    input: TelegramChatTextInput,
  ): Promise<void> {
    await this.call<TelegramMessage>(botToken, 'sendMessage', {
      chat_id: input.chatId,
      link_preview_options: { is_disabled: true },
      text: input.text,
      ...(input.buttons?.length
        ? { reply_markup: { inline_keyboard: toKeyboard(input.buttons) } }
        : {}),
    });
  }

  /** A photo or video Telegram downloads itself from `mediaUrl`. */
  async sendChatMedia(
    botToken: string,
    input: TelegramChatMediaInput,
  ): Promise<void> {
    await this.call<TelegramMessage>(
      botToken,
      input.kind === 'photo' ? 'sendPhoto' : 'sendVideo',
      {
        caption: input.caption,
        chat_id: input.chatId,
        [input.kind]: input.mediaUrl,
      },
    );
  }

  /** "typing…" under the bot's name, for about five seconds. */
  async sendTyping(botToken: string, chatId: string): Promise<void> {
    await this.call<boolean>(botToken, 'sendChatAction', {
      action: 'typing',
      chat_id: chatId,
    });
  }

  /** Stop the spinner on a pressed button, with an optional short notice. */
  async answerCallbackQuery(
    botToken: string,
    input: { callbackQueryId: string; text?: string },
  ): Promise<void> {
    await this.call<boolean>(botToken, 'answerCallbackQuery', {
      callback_query_id: input.callbackQueryId,
      text: input.text,
    });
  }

  /** Take the buttons off a message, so they cannot be pressed again. */
  async removeButtons(
    botToken: string,
    input: { chatId: string; messageId: string },
  ): Promise<void> {
    await this.call<TelegramMessage>(botToken, 'editMessageReplyMarkup', {
      chat_id: input.chatId,
      message_id: Number(input.messageId),
      reply_markup: { inline_keyboard: [] },
    });
  }

  private sendMessage(
    botToken: string,
    input: TelegramSendInput,
  ): Promise<TelegramMessage> {
    switch (input.contentType) {
      case DistributionContentType.TEXT:
        return this.call<TelegramMessage>(botToken, 'sendMessage', {
          chat_id: input.chatId,
          parse_mode: ParseMode.HTML,
          text: input.text || '',
        });
      case DistributionContentType.PHOTO:
        return this.call<TelegramMessage>(botToken, 'sendPhoto', {
          caption: input.caption,
          chat_id: input.chatId,
          parse_mode: ParseMode.HTML,
          photo: input.mediaUrl || '',
        });
      case DistributionContentType.VIDEO:
        return this.call<TelegramMessage>(botToken, 'sendVideo', {
          caption: input.caption,
          chat_id: input.chatId,
          parse_mode: ParseMode.HTML,
          video: input.mediaUrl || '',
        });
      default:
        throw new Error(`Unsupported content type: ${input.contentType}`);
    }
  }

  private async call<TResult>(
    botToken: string,
    method: string,
    body: Record<string, unknown>,
  ): Promise<TResult> {
    let statusCode: number | undefined;
    let payload: TelegramApiResponse<TResult> | undefined;
    try {
      const response = await firstValueFrom(
        this.httpService.post<TelegramApiResponse<TResult>>(
          `${TELEGRAM_API_BASE_URL}/bot${botToken}/${method}`,
          body,
          {
            headers: { 'Content-Type': 'application/json' },
            // Read Telegram's own error body instead of an axios exception
            // that carries the request URL, which contains the bot token.
            validateStatus: () => true,
          },
        ),
      );
      statusCode = response.status;
      payload = response.data;
    } catch (error: unknown) {
      throw new TelegramApiError(
        `Telegram ${method} did not answer: ${error instanceof Error ? error.name : 'request failed'}`,
        'unavailable',
        undefined,
      );
    }

    if (payload?.ok && payload.result !== undefined) {
      return payload.result;
    }

    const failureStatus = payload?.error_code ?? statusCode;
    const kind = classifyFailure(failureStatus);
    const retryAfter = payload?.parameters?.retry_after;
    throw new TelegramApiError(
      kind === 'rate_limited'
        ? `Telegram rate limit on ${method}`
        : `Telegram ${method} failed: ${payload?.description ?? 'no description'}`,
      kind,
      failureStatus,
      kind === 'rate_limited' && retryAfter !== undefined
        ? retryAfter * 1000
        : undefined,
    );
  }
}
