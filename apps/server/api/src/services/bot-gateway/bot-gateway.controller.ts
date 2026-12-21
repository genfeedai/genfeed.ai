import { SkipRoles } from '@api/helpers/decorators/roles/roles.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { DiscordBotAdapter } from '@api/services/bot-gateway/adapters/discord-bot.adapter';
import { SlackBotAdapter } from '@api/services/bot-gateway/adapters/slack-bot.adapter';
import { TelegramBotAdapter } from '@api/services/bot-gateway/adapters/telegram-bot.adapter';
import { WhatsappBotAdapter } from '@api/services/bot-gateway/adapters/whatsapp-bot.adapter';
import { sendBotCommandReply } from '@api/services/bot-gateway/bot-command-reply.util';
import { BotGatewayService } from '@api/services/bot-gateway/bot-gateway.service';
import { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import { TelegramChatTransport } from '@api/services/bot-gateway/chat/telegram-chat.transport';
import { WhatsappChatTransport } from '@api/services/bot-gateway/chat/whatsapp-chat.transport';
import { DiscordChatInteractionsService } from '@api/services/bot-gateway/services/discord-chat-interactions.service';
import { SlackChatEventsService } from '@api/services/bot-gateway/services/slack-chat-events.service';
import { TelegramGroupConnectService } from '@api/services/bot-gateway/services/telegram-group-connect.service';
import { readWhatsappSender } from '@api/services/bot-gateway/whatsapp-inbound.util';
import {
  BotInteractionType,
  BotResponseType,
  CredentialPlatform,
} from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { Public } from '@libs/decorators/public.decorator';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  BadRequestException,
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  type RawBodyRequest,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';

const EMPTY_TWIML = '<Response/>';

@AutoSwagger()
@Public()
@Controller('webhooks/bot')
export class BotGatewayController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    readonly _configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly botGatewayService: BotGatewayService,
    private readonly discordAdapter: DiscordBotAdapter,
    private readonly discordChat: DiscordChatInteractionsService,
    private readonly slackAdapter: SlackBotAdapter,
    private readonly slackChat: SlackChatEventsService,
    private readonly telegramAdapter: TelegramBotAdapter,
    private readonly telegramGroupConnect: TelegramGroupConnectService,
    private readonly telegramChat: TelegramChatTransport,
    private readonly botChat: BotChatService,
    private readonly whatsappAdapter: WhatsappBotAdapter,
    private readonly whatsappChat: WhatsappChatTransport,
  ) {}

  @HttpCode(200)
  @Post('discord')
  async handleDiscordInteraction(
    @Req() request: RawBodyRequest<Request>,
    @Body() body: unknown, // body-validation-audit: ignore - the Ed25519 signature over the raw body is verified before the adapter reads the interaction
    @Headers('x-signature-ed25519') signature: string,
    @Headers('x-signature-timestamp') timestamp: string,
    @Res({ passthrough: true }) httpResponse: Response,
  ): Promise<Record<string, unknown>> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const rawBody = request.rawBody;
    if (!rawBody) {
      this.loggerService.error(`${url} no raw body available`);
      throw new BadRequestException('Invalid request: missing body');
    }

    if (!signature || !timestamp) {
      this.loggerService.error(`${url} missing signature headers`);
      throw new BadRequestException('Invalid request: missing signature');
    }

    const isValid = await this.discordAdapter.validateSignature(
      rawBody,
      signature,
      timestamp,
    );

    if (!isValid) {
      this.loggerService.warn(`${url} invalid signature`);
      throw new HttpException(
        { detail: 'Invalid signature', title: 'Unauthorized' },
        HttpStatus.UNAUTHORIZED,
      );
    }

    const interactionType = this.discordAdapter.getInteractionType(body);

    this.loggerService.log(`${url} received interaction`, {
      type: interactionType,
    });

    if (interactionType === BotInteractionType.PING) {
      this.loggerService.log(`${url} responding to PING`);
      return this.botGatewayService.handlePing(CredentialPlatform.DISCORD);
    }

    const answer = await this.discordChat.answer(body);
    if (answer) {
      // Follow-ups to an interaction fail until Discord has the first answer.
      httpResponse.once('finish', () => {
        answer.afterReply().catch((error: unknown) => {
          this.loggerService.error(`${url} Discord chat failed`, error);
        });
      });
      return answer.reply;
    }

    if (interactionType === BotInteractionType.APPLICATION_COMMAND) {
      const response = await this.botGatewayService.handleInteraction(
        CredentialPlatform.DISCORD,
        body,
      );

      switch (response.type) {
        case 'deferred':
          return this.discordAdapter.buildImmediateResponse(
            BotResponseType.DEFERRED_CHANNEL_MESSAGE,
          );

        case 'text':
        case 'error':
          return this.discordAdapter.buildImmediateResponse(
            BotResponseType.CHANNEL_MESSAGE,
            response.message,
            response,
          );

        case 'media':
          return {
            data: {
              content: response.message || '',
              embeds:
                response.mediaType === 'image'
                  ? [{ image: { url: response.mediaUrl } }]
                  : [],
            },
            type: BotResponseType.CHANNEL_MESSAGE,
          };

        default:
          return this.discordAdapter.buildImmediateResponse(
            BotResponseType.CHANNEL_MESSAGE,
            'Unknown response type',
          );
      }
    }

    this.loggerService.warn(`${url} unknown interaction type`, {
      type: interactionType,
    });

    return this.discordAdapter.buildImmediateResponse(
      BotResponseType.CHANNEL_MESSAGE,
      'Unsupported interaction type',
    );
  }

  @HttpCode(200)
  @Post('telegram')
  async handleTelegramEvent(
    @Req() request: RawBodyRequest<Request>,
    @Body() body: Record<string, unknown>, // body-validation-audit: ignore - the secret token header is verified before the adapter reads the update
    @Headers('x-telegram-bot-api-secret-token') secretToken: string,
  ): Promise<Record<string, unknown>> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const rawBody = request.rawBody || JSON.stringify(body);
    const isValid = await this.telegramAdapter.validateSignature(
      rawBody,
      secretToken,
    );

    if (!isValid) {
      this.loggerService.warn(`${url} invalid Telegram webhook secret`);
      throw new HttpException(
        { detail: 'Invalid signature', title: 'Unauthorized' },
        HttpStatus.UNAUTHORIZED,
      );
    }

    const groupStart = this.telegramAdapter.parseGroupStart(body);
    if (groupStart) {
      const reply = await this.telegramGroupConnect.connect(groupStart);
      if (reply) {
        await this.replyToGroupStart(groupStart.chatId, reply);
      }
      return { ok: true };
    }

    const press = this.telegramChat.readPress(body);
    if (press) {
      await this.botChat.handlePress(press);
      return { ok: true };
    }

    const chatMessage = this.telegramChat.readMessage(body);
    if (chatMessage) {
      await this.botChat.handleMessage(chatMessage);
      return { ok: true };
    }

    const interactionType = this.telegramAdapter.getInteractionType(body);
    if (interactionType !== BotInteractionType.APPLICATION_COMMAND) {
      return { ok: true };
    }

    const response = await this.botGatewayService.handleInteraction(
      CredentialPlatform.TELEGRAM,
      body,
    );

    const chatId = this.telegramAdapter.extractChatId(body);
    if (!chatId) {
      this.loggerService.warn(`${url} could not resolve Telegram chat id`);
      return { ok: true };
    }

    if (response.type === 'media' && response.mediaUrl && response.mediaType) {
      await this.telegramAdapter.sendFollowupMedia(
        '',
        chatId,
        response.mediaUrl,
        response.mediaType,
        response.message,
      );
      return { ok: true };
    }

    await this.telegramAdapter.sendFollowupMessage(
      '',
      chatId,
      response.message || 'Command processed',
      response.link,
    );

    return { ok: true };
  }

  /**
   * The code is spent by now, so a reply that fails must not make Telegram send
   * the message again: the group would read "expired" though it is connected.
   */
  private async replyToGroupStart(
    chatId: string,
    reply: string,
  ): Promise<void> {
    try {
      await this.telegramAdapter.sendFollowupMessage('', chatId, reply);
    } catch (error: unknown) {
      this.loggerService.warn('Telegram group connect reply was not sent', {
        reason: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  /** Every reply goes out as its own message, so Twilio gets an empty answer. */
  @HttpCode(200)
  @Header('Content-Type', 'text/xml')
  @Post('whatsapp')
  @SkipRoles()
  async handleWhatsappMessage(
    @Body() body: Record<string, string>, // body-validation-audit: ignore - Twilio's signature over every field is verified before the body is read
    @Headers('x-twilio-signature') signature: string,
  ): Promise<string> {
    const form = new URLSearchParams(body).toString();
    if (!this.whatsappAdapter.validateSignature(form, signature)) {
      this.loggerService.warn('Invalid WhatsApp webhook signature');
      throw new HttpException(
        { detail: 'Invalid signature', title: 'Unauthorized' },
        HttpStatus.UNAUTHORIZED,
      );
    }

    const press = this.whatsappChat.readPress(body);
    const chatMessage = this.whatsappChat.readMessage(body);
    if (press) {
      await this.botChat.handlePress(press);
    } else if (chatMessage) {
      await this.botChat.handleMessage(chatMessage);
    } else {
      await this.handleWhatsappCommand(body);
    }
    return EMPTY_TWIML;
  }

  private async handleWhatsappCommand(body: unknown): Promise<void> {
    const sender = readWhatsappSender(body);
    if (
      !sender ||
      this.whatsappAdapter.getInteractionType(body) !==
        BotInteractionType.APPLICATION_COMMAND
    ) {
      return;
    }
    const response = await this.botGatewayService.handleInteraction(
      CredentialPlatform.WHATSAPP,
      body,
    );
    await sendBotCommandReply(
      this.whatsappAdapter,
      sender.remoteUserId,
      response,
    );
  }

  @HttpCode(200)
  @Post('slack')
  async handleSlackEvent(
    @Req() request: RawBodyRequest<Request>,
    @Body() body: Record<string, unknown>, // body-validation-audit: ignore - the Slack signature over the raw body is verified before anything reads the event, the press or the command
    @Headers('x-slack-signature') signature: string,
    @Headers('x-slack-request-timestamp') timestamp: string,
    @Res({ passthrough: true }) httpResponse: Response,
  ): Promise<Record<string, unknown>> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const rawBody = request.rawBody;
    if (!rawBody) {
      this.loggerService.error(`${url} no raw body available`);
      throw new BadRequestException('Invalid request: missing body');
    }

    if (!signature || !timestamp) {
      this.loggerService.error(`${url} missing Slack signature headers`);
      throw new BadRequestException('Invalid request: missing signature');
    }

    const isValid = await this.slackAdapter.validateSignature(
      rawBody,
      signature,
      timestamp,
    );

    if (!isValid) {
      this.loggerService.warn(`${url} invalid Slack signature`);
      throw new HttpException(
        { detail: 'Invalid signature', title: 'Unauthorized' },
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Slack signs the URL challenge too, so it is answered once verified.
    if (body.type === 'url_verification') {
      this.loggerService.log(`${url} responding to Slack URL verification`);
      return { challenge: body.challenge };
    }

    this.loggerService.log(`${url} received Slack event`, {
      type: body.type || body.command,
    });

    // A button press comes as a form whose `payload` field holds the JSON.
    const event =
      typeof body.payload === 'string' ? this.readSlackPayload(body) : body;
    if (await this.slackChat.removeInstallation(event)) return { ok: true };
    const answer = await this.slackChat.answer(event);
    if (answer) {
      // Slack sends the event again unless it has a 200 within 3 seconds.
      httpResponse.once('finish', () => {
        answer.afterReply().catch((error: unknown) => {
          this.loggerService.error(`${url} Slack chat failed`, error);
        });
      });
      return { ok: true };
    }

    const interactionType = this.slackAdapter.getInteractionType(body);

    if (interactionType === BotInteractionType.APPLICATION_COMMAND) {
      const response = await this.botGatewayService.handleInteraction(
        CredentialPlatform.SLACK,
        body,
      );

      switch (response.type) {
        case 'deferred':
          return this.slackAdapter.buildImmediateResponse(
            BotResponseType.DEFERRED_CHANNEL_MESSAGE,
          );

        case 'text':
        case 'error':
          return this.slackAdapter.buildImmediateResponse(
            BotResponseType.CHANNEL_MESSAGE,
            response.message,
            response,
          );

        default:
          return this.slackAdapter.buildImmediateResponse(
            BotResponseType.CHANNEL_MESSAGE,
            response.message || 'Command processed',
          );
      }
    }

    return { ok: true };
  }

  private readSlackPayload(body: Record<string, unknown>): unknown {
    try {
      return JSON.parse(String(body.payload));
    } catch {
      throw new BadRequestException('Invalid request: unreadable payload');
    }
  }
}
