import { truncateByCodePoint } from '@api/helpers/utils/provider-text/provider-text.util';
import type {
  BotChatButton,
  BotChatMessage,
  BotChatNotice,
  BotChatPress,
  BotChatTextOptions,
  BotChatTransport,
} from '@api/services/bot-gateway/chat/bot-chat.types';
import { splitChatText } from '@api/services/bot-gateway/chat/bot-chat-text.util';
import {
  readWhatsappSender,
  type WhatsappInboundMessage,
} from '@api/services/bot-gateway/whatsapp-inbound.util';
import { CacheService } from '@api/services/cache/cache.service';
import { WhatsappService } from '@api/services/integrations/whatsapp/services/whatsapp.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { safeFetch } from '@libs/security/destination-guard';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { isAxiosError } from 'axios';

const MAX_TEXT_LENGTH = 1600;
const MAX_CAPTION_LENGTH = 1024;
const MAX_BUTTON_TITLE_LENGTH = 20;
const MAX_BUTTONS_PER_MESSAGE = 3;
const RETRY_WAIT_MS = 1000;
const RETRYABLE_STATUSES: ReadonlySet<number | undefined> = new Set([429, 503]);

/** Twilio keeps a stored message until it is deleted. */
const TEMPLATE_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Twilio's answer to the id of a stored message it does not have. */
const UNKNOWN_TEMPLATE_CODE = 21655;

const FILE_CHECK_TIMEOUT_MS = 10_000;
const MEGABYTE = 1024 * 1024;
const MEDIA_RULES = {
  photo: {
    maxBytes: 5 * MEGABYTE,
    types: new Set(['image/jpeg', 'image/png']),
  },
  video: {
    maxBytes: 16 * MEGABYTE,
    types: new Set(['video/3gpp', 'video/mp4']),
  },
};

const WHITESPACE_RUN_PATTERN = /\s+/g;

/** A WhatsApp chat with Genfeed's number, which Twilio connects. */
@Traced()
@Injectable()
export class WhatsappChatTransport implements BotChatTransport {
  readonly platform = CredentialPlatform.WHATSAPP;

  constructor(
    private readonly configService: ConfigService,
    private readonly whatsapp: WhatsappService,
    private readonly cacheService: CacheService,
  ) {}

  /** A new message to the agent, or null for a command or a button press. */
  readMessage(body: unknown): BotChatMessage | null {
    const message = (body as WhatsappInboundMessage | undefined) ?? {};
    const sender = readWhatsappSender(body);
    if (!sender || !message.MessageSid || message.ButtonPayload) return null;
    const text = message.Body?.trim() ?? '';
    const hasMedia = Number(message.NumMedia) > 0;
    if (text.startsWith('/') || (!text && !hasMedia)) return null;
    return {
      ...sender,
      messageId: message.MessageSid,
      platform: this.platform,
      text,
    };
  }

  readPress(body: unknown): BotChatPress | null {
    const message = (body as WhatsappInboundMessage | undefined) ?? {};
    const sender = readWhatsappSender(body);
    if (!sender || !message.MessageSid || !message.ButtonPayload) return null;
    return {
      data: message.ButtonPayload,
      platform: this.platform,
      pressId: message.MessageSid,
      remoteUserId: sender.remoteUserId,
    };
  }

  /**
   * The text goes out first and the buttons after it, because a message with
   * buttons is stored at Twilio and must not carry what the person reads.
   */
  async sendText(
    remoteUserId: string,
    text: string,
    options: BotChatTextOptions = {},
  ): Promise<void> {
    this.assertConfigured();
    const { buttons, choices } = this.writeButtons(options.buttons ?? []);
    const { link } = options;
    const message = [text, choices, link && `${link.label}: ${link.url}`]
      .filter(Boolean)
      .join('\n\n');
    for (const body of splitChatText(message, MAX_TEXT_LENGTH)) {
      await this.withRetry(() =>
        this.whatsapp.sendTextMessage({ body, to: remoteUserId }),
      );
    }
    for (let at = 0; at < buttons.length; at += MAX_BUTTONS_PER_MESSAGE) {
      await this.sendButtons(
        remoteUserId,
        buttons.slice(at, at + MAX_BUTTONS_PER_MESSAGE),
      );
    }
  }

  async sendMedia(
    remoteUserId: string,
    media: { caption?: string; kind: 'photo' | 'video'; url: string },
  ): Promise<void> {
    this.assertConfigured();
    await this.assertSendable(media);
    await this.withRetry(() =>
      this.whatsapp.sendMediaMessage({
        body: truncateByCodePoint(media.caption ?? '', MAX_CAPTION_LENGTH),
        mediaUrl: media.url,
        to: remoteUserId,
      }),
    );
  }

  async showTyping(_remoteUserId: string, inboundId: string): Promise<void> {
    this.assertConfigured();
    await this.whatsapp.sendTyping(inboundId);
  }

  /** WhatsApp shows the press itself, and has no notice to add to it. */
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

  /**
   * A title holds 20 characters. When one is longer, all are numbered and the
   * text lists them in full.
   */
  private writeButtons(buttons: BotChatButton[]): {
    buttons: BotChatButton[];
    choices: string;
  } {
    const full = buttons.map(({ data, label }, index) => ({
      data,
      label:
        label.replace(WHITESPACE_RUN_PATTERN, ' ').trim() ||
        `Option ${index + 1}`,
    }));
    if (full.every(({ label }) => label.length <= MAX_BUTTON_TITLE_LENGTH)) {
      return { buttons: full, choices: '' };
    }
    const numbered = full.map(({ data, label }, index) => ({
      data,
      label: `${index + 1}. ${label}`,
    }));
    return {
      buttons: numbered.map(({ data, label }) => ({
        data,
        label: truncateByCodePoint(label, MAX_BUTTON_TITLE_LENGTH),
      })),
      choices: numbered.map(({ label }) => label).join('\n'),
    };
  }

  private async sendButtons(
    remoteUserId: string,
    buttons: BotChatButton[],
  ): Promise<void> {
    const variables = Object.fromEntries(
      buttons.flatMap(({ data, label }, index) => [
        [String(index * 2 + 1), label],
        [String(index * 2 + 2), data],
      ]),
    );
    const send = async (): Promise<void> => {
      const templateSid = await this.findTemplate(buttons.length);
      await this.withRetry(() =>
        this.whatsapp.sendTemplateMessage({
          templateSid,
          to: remoteUserId,
          variables,
        }),
      );
    };
    try {
      await send();
    } catch (error: unknown) {
      if (
        !isAxiosError<{ code?: number }>(error) ||
        error.response?.data?.code !== UNKNOWN_TEMPLATE_CODE
      ) {
        throw error;
      }
      await this.cacheService.del(this.templateKey(buttons.length));
      await send();
    }
  }

  /** One stored message per number of buttons serves every chat. */
  private async findTemplate(buttonCount: number): Promise<string> {
    const key = this.templateKey(buttonCount);
    const known = await this.cacheService.get<string>(key);
    if (known) return known;
    const templateSid = await this.whatsapp.createQuickReplyTemplate({
      body: 'Choose an answer:',
      buttonCount,
      name: `genfeed_choice_${buttonCount}`,
    });
    await this.cacheService.set(key, templateSid, {
      ttl: TEMPLATE_TTL_SECONDS,
    });
    return templateSid;
  }

  private templateKey(buttonCount: number): string {
    const accountSid = this.configService.get('WHATSAPP_TWILIO_ACCOUNT_SID');
    return `bot-chat:whatsapp:choice:${accountSid}:${buttonCount}`;
  }

  /** Twilio refuses a file only after it accepted the message. */
  private async assertSendable(media: {
    kind: 'photo' | 'video';
    url: string;
  }): Promise<void> {
    const response = await safeFetch(
      media.url,
      { signal: AbortSignal.timeout(FILE_CHECK_TIMEOUT_MS) },
      { maxRedirects: 3 },
    );
    await response.body?.cancel();
    const { maxBytes, types } = MEDIA_RULES[media.kind];
    const type = response.headers.get('content-type')?.split(';')[0].trim();
    const bytes = Number(response.headers.get('content-length'));
    if (
      !response.ok ||
      !types.has(type ?? '') ||
      !(bytes > 0 && bytes <= maxBytes)
    ) {
      throw new Error(
        `WhatsApp cannot take this file (status ${response.status}, type ${type}, ${bytes} bytes)`,
      );
    }
  }

  /** Nothing sends a reply a second time, so a passing failure gets one retry. */
  private async withRetry(send: () => Promise<unknown>): Promise<void> {
    try {
      await send();
    } catch (error: unknown) {
      if (
        !isAxiosError(error) ||
        !RETRYABLE_STATUSES.has(error.response?.status)
      ) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS));
      await send();
    }
  }

  private assertConfigured(): void {
    const isConfigured = (
      [
        'WHATSAPP_TWILIO_ACCOUNT_SID',
        'WHATSAPP_TWILIO_AUTH_TOKEN',
        'WHATSAPP_TWILIO_PHONE_NUMBER',
      ] as const
    ).every((key) => Boolean(this.configService.get(key)));
    if (!isConfigured) {
      throw new ServiceUnavailableException('WhatsApp is not set up');
    }
  }
}
