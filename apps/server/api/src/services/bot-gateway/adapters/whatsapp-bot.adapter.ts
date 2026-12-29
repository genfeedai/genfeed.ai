import { createHmac } from 'node:crypto';
import { isMatchingSecret } from '@api/helpers/utils/secret-compare/secret-compare.util';
import {
  isBotTextCommand,
  readBotCommandInput,
  readBotTextCommand,
} from '@api/services/bot-gateway/bot-text-command.util';
import { WhatsappChatTransport } from '@api/services/bot-gateway/chat/whatsapp-chat.transport';
import {
  readWhatsappSender,
  type WhatsappInboundMessage,
} from '@api/services/bot-gateway/whatsapp-inbound.util';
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
import { Injectable } from '@nestjs/common';

const TRAILING_SLASHES_PATTERN = /\/+$/;

/** WhatsApp through Twilio: checks its requests and answers typed commands. */
@Traced()
@Injectable()
export class WhatsappBotAdapter implements IBotPlatformAdapter {
  private readonly context = { service: WhatsappBotAdapter.name };
  readonly platform = CredentialPlatform.WHATSAPP;

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly chat: WhatsappChatTransport,
  ) {}

  /**
   * Twilio signs the public address it called, then every form field in name
   * order, each name and value written one after the other.
   */
  validateSignature(body: Buffer | string, signature: string): boolean {
    const authToken = this.configService.get('WHATSAPP_TWILIO_AUTH_TOKEN');
    const baseUrl = this.configService.get('GENFEEDAI_WEBHOOKS_URL');
    if (!authToken || !baseUrl) {
      this.loggerService.warn(
        'WhatsApp is not set up, rejecting its webhook',
        this.context,
      );
      return false;
    }
    const fields = [...new URLSearchParams(body.toString())]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .flat();
    const expected = createHmac('sha1', authToken)
      .update(
        [
          `${baseUrl.replace(TRAILING_SLASHES_PATTERN, '')}/v1/webhooks/bot/whatsapp`,
          ...fields,
        ].join(''),
      )
      .digest('base64');
    return isMatchingSecret(expected, signature);
  }

  getInteractionType(body: unknown): BotInteractionType | null {
    return isBotTextCommand((body as WhatsappInboundMessage)?.Body)
      ? BotInteractionType.APPLICATION_COMMAND
      : null;
  }

  parseMessage(body: unknown): IBotMessage | null {
    const sender = readWhatsappSender(body);
    const text = (body as WhatsappInboundMessage)?.Body;
    if (!sender || !isBotTextCommand(text)) return null;

    const command = readBotTextCommand(text);
    if (!command.type) {
      this.loggerService.warn('Unknown WhatsApp command', {
        ...this.context,
        commandToken: command.name,
      });
      return null;
    }
    return {
      ...readBotCommandInput(command.type, command.args),
      applicationId: 'whatsapp',
      chatId: sender.remoteUserId,
      command: command.type,
      interactionToken: sender.remoteUserId,
      isSharedChat: false,
      platform: this.platform,
      platformUserId: sender.remoteUserId,
      platformUserLabel: sender.remoteLabel,
      rawPayload: body,
    };
  }

  buildImmediateResponse(
    _type: BotResponseType,
    message?: string,
  ): Record<string, unknown> {
    return { message: message || 'ok', ok: true };
  }

  async sendFollowupMessage(
    _applicationId: string,
    remoteUserId: string,
    message: string,
    link?: IBotReplyLink,
  ): Promise<void> {
    await this.chat.sendText(remoteUserId, message, { link });
  }

  /** WhatsApp refuses large files; the person then gets the page instead. */
  async sendFollowupMedia(
    _applicationId: string,
    remoteUserId: string,
    url: string,
    type: 'image' | 'video',
    caption?: string,
    viewUrl?: string,
  ): Promise<void> {
    try {
      await this.chat.sendMedia(remoteUserId, {
        caption,
        kind: type === 'image' ? 'photo' : 'video',
        url,
      });
    } catch (error: unknown) {
      this.loggerService.warn('A file could not be sent to WhatsApp', {
        ...this.context,
        error,
      });
      await this.chat.sendText(
        remoteUserId,
        caption || `Your ${type} is ready in Genfeed.`,
        viewUrl ? { link: { label: 'Open in Genfeed', url: viewUrl } } : {},
      );
    }
  }
}
