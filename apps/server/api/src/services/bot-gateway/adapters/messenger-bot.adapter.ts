import { verifyMetaWebhookSignature } from '@api/collections/social-inbox/services/instagram-webhook.util';
import {
  isBotTextCommand,
  readBotCommandInput,
  readBotTextCommand,
} from '@api/services/bot-gateway/bot-text-command.util';
import { MessengerChatTransport } from '@api/services/bot-gateway/chat/messenger-chat.transport';
import { readMessengerInbound } from '@api/services/bot-gateway/messenger-inbound.util';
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

/** Genfeed's own Facebook Page in Messenger: answers typed commands. */
@Traced()
@Injectable()
export class MessengerBotAdapter implements IBotPlatformAdapter {
  private readonly context = { service: MessengerBotAdapter.name };
  readonly platform = CredentialPlatform.FACEBOOK;

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly chat: MessengerChatTransport,
  ) {}

  /** Meta signs the exact bytes it sent with the app's secret. */
  validateSignature(body: Buffer | string, signature: string): boolean {
    const appSecret = this.configService.get('FACEBOOK_APP_SECRET');
    if (!appSecret) {
      this.loggerService.warn(
        'Messenger is not set up, rejecting its webhook',
        this.context,
      );
      return false;
    }
    return verifyMetaWebhookSignature(Buffer.from(body), signature, [
      appSecret,
    ]);
  }

  getInteractionType(event: unknown): BotInteractionType | null {
    return readMessengerInbound(event)?.kind === 'command'
      ? BotInteractionType.APPLICATION_COMMAND
      : null;
  }

  parseMessage(event: unknown): IBotMessage | null {
    const inbound = readMessengerInbound(event);
    if (!inbound || !isBotTextCommand(inbound.text)) return null;

    const command = readBotTextCommand(inbound.text);
    if (!command.type) {
      this.loggerService.warn('Unknown Messenger command', {
        ...this.context,
        commandToken: command.name,
      });
      return null;
    }
    return {
      ...readBotCommandInput(command.type, command.args),
      applicationId: 'messenger',
      chatId: inbound.remoteUserId,
      command: command.type,
      interactionToken: inbound.remoteUserId,
      isSharedChat: false,
      platform: this.platform,
      platformUserId: inbound.remoteUserId,
      platformUserLabel: inbound.remoteLabel,
      rawPayload: event,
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

  /** Messenger refuses large files; the person then gets the page instead. */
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
      this.loggerService.warn('A file could not be sent to Messenger', {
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
