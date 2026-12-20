import { isMatchingSecret } from '@api/helpers/utils/secret-compare/secret-compare.util';
import {
  type BotTextCommand,
  isBotTextCommand,
  readBotCommandInput,
  readBotTextCommand,
} from '@api/services/bot-gateway/bot-text-command.util';
import { telegramSenderLabel } from '@api/services/bot-gateway/telegram-sender-label.util';
import type {
  TelegramGroupStart,
  TelegramUpdate,
  TelegramUpdateMessage,
} from '@api/services/bot-gateway/telegram-update.types';
import {
  BotInteractionType,
  BotResponseType,
  CredentialPlatform,
} from '@genfeedai/contracts';
import type {
  IBotMessage,
  IBotPlatformAdapter,
  IBotReplyLink,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const LEADING_AT_SIGN_PATTERN = /^@/;

@Traced()
@Injectable()
export class TelegramBotAdapter implements IBotPlatformAdapter {
  private readonly constructorName: string = String(this.constructor.name);
  readonly platform = CredentialPlatform.TELEGRAM;

  private readonly botUsername: string | undefined;
  private readonly telegramApiBaseUrl: string;
  private readonly webhookSecret: string | undefined;

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
  ) {
    const botToken = this.configService.get('TELEGRAM_BOT_TOKEN');
    this.telegramApiBaseUrl = botToken
      ? `https://api.telegram.org/bot${botToken}`
      : '';
    this.botUsername = this.configService
      .get('TELEGRAM_BOT_USERNAME')
      ?.replace(LEADING_AT_SIGN_PATTERN, '')
      .toLowerCase();
    this.webhookSecret = this.configService.get('TELEGRAM_WEBHOOK_SECRET');
  }

  validateSignature(_body: Buffer | string, signature: string): boolean {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!this.webhookSecret) {
      this.loggerService.warn(
        `${url} TELEGRAM_WEBHOOK_SECRET is not set, rejecting Telegram webhook`,
      );
      return false;
    }

    const isValid = isMatchingSecret(this.webhookSecret, signature);
    if (!isValid) {
      this.loggerService.warn(`${url} invalid Telegram webhook secret`);
    }

    return isValid;
  }

  getInteractionType(body: unknown): BotInteractionType | null {
    const message = this.getCommandMessage(body);
    if (!isBotTextCommand(message?.text)) {
      return null;
    }

    // As a group admin the bot sees every command there, also those meant for
    // other bots, so it answers only what is clearly its own.
    if (
      message.chat?.type !== 'private' &&
      !this.isOwnGroupCommand(readBotTextCommand(message.text))
    ) {
      return null;
    }

    return BotInteractionType.APPLICATION_COMMAND;
  }

  /**
   * The `/start <code>` sent when a person adds the bot to a group from
   * Genfeed, or null for every other message. An edit never counts as one.
   */
  parseGroupStart(body: unknown): TelegramGroupStart | null {
    const message = (body as TelegramUpdate)?.message;
    const chat = message?.chat;
    if (!message?.text || !chat?.id || !message.from?.id) {
      return null;
    }
    if (chat.type !== 'group' && chat.type !== 'supergroup') {
      return null;
    }

    if (!isBotTextCommand(message.text)) {
      return null;
    }
    const command = readBotTextCommand(message.text);
    if (
      command.name !== 'start' ||
      !command.args ||
      !this.isAddressedToBot(command)
    ) {
      return null;
    }

    return {
      chatId: String(chat.id),
      code: command.args,
      senderId: String(message.from.id),
      title: chat.title,
      username: chat.username,
    };
  }

  parseMessage(body: unknown): IBotMessage | null {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const message = this.getCommandMessage(body);

    if (!message?.text || !message.chat?.id || !message.from?.id) {
      return null;
    }

    const command = readBotTextCommand(message.text);
    if (!command.type) {
      this.loggerService.warn(`${url} unknown command`, {
        commandToken: command.name,
      });
      return null;
    }

    const chatId = String(message.chat.id);

    return {
      ...readBotCommandInput(command.type, command.args),
      applicationId: 'telegram',
      chatId,
      command: command.type,
      interactionToken: chatId,
      isSharedChat: message.chat.type !== 'private',
      platform: this.platform,
      platformUserId: String(message.from.id),
      platformUserLabel: telegramSenderLabel(message.from),
      rawPayload: body,
    };
  }

  buildImmediateResponse(
    _type: BotResponseType,
    message?: string,
  ): Record<string, unknown> {
    return {
      message: message || 'ok',
      ok: true,
    };
  }

  async sendFollowupMessage(
    _applicationId: string,
    chatId: string,
    message: string,
    link?: IBotReplyLink,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.ensureTelegramApiConfigured(url);

    try {
      await firstValueFrom(
        this.httpService.post(
          `${this.telegramApiBaseUrl}/sendMessage`,
          {
            chat_id: chatId,
            text: message,
            ...(link && {
              reply_markup: {
                inline_keyboard: [[{ text: link.label, url: link.url }]],
              },
            }),
          },
          {
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed to send Telegram message`, error);
      throw error;
    }
  }

  async sendFollowupMedia(
    _applicationId: string,
    chatId: string,
    mediaUrl: string,
    type: 'image' | 'video',
    caption?: string,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.ensureTelegramApiConfigured(url);

    const method = type === 'image' ? 'sendPhoto' : 'sendVideo';
    const mediaKey = type === 'image' ? 'photo' : 'video';

    try {
      await firstValueFrom(
        this.httpService.post(
          `${this.telegramApiBaseUrl}/${method}`,
          {
            [mediaKey]: mediaUrl,
            caption,
            chat_id: chatId,
          },
          {
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed to send Telegram media`, error);
      throw error;
    }
  }

  extractChatId(body: unknown): string | null {
    const message = this.getCommandMessage(body);
    if (!message?.chat?.id) {
      return null;
    }
    return String(message.chat.id);
  }

  private isAddressedToBot(command: BotTextCommand): boolean {
    return (
      !command.botUsername ||
      !this.botUsername ||
      command.botUsername === this.botUsername
    );
  }

  private isOwnGroupCommand(command: BotTextCommand): boolean {
    // `/start` in a group only ever connects the group; see `parseGroupStart`.
    return (
      command.name !== 'start' &&
      Boolean(command.type) &&
      this.isAddressedToBot(command)
    );
  }

  private getCommandMessage(body: unknown): TelegramUpdateMessage | undefined {
    const update = body as TelegramUpdate;
    return update?.message || update?.edited_message;
  }

  private ensureTelegramApiConfigured(url: string): void {
    if (!this.telegramApiBaseUrl) {
      this.loggerService.error(
        `${url} TELEGRAM_BOT_TOKEN not configured for bot gateway`,
      );
      throw new Error('TELEGRAM_BOT_TOKEN is not configured');
    }
  }
}
