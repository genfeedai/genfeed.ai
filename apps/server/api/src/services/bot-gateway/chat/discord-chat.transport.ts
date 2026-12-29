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
import type {
  DiscordInteraction,
  DiscordReplyContext,
} from '@api/services/bot-gateway/discord-interaction.types';
import { CacheService } from '@api/services/cache/cache.service';
import { DiscordBotApiService } from '@api/services/integrations/discord/services/discord-bot-api.service';
import type {
  DiscordActionRow,
  DiscordButton,
  DiscordFile,
  DiscordMessage,
} from '@api/services/integrations/discord/services/discord-bot-api.types';
import { BotInteractionType, CredentialPlatform } from '@genfeedai/contracts';
import type { IBotReplyLink } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { downloadDiscordAttachment } from '@libs/security/discord-media-attachment';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** The slash command a person writes to the agent with, and its one option. */
export const DISCORD_CHAT_COMMAND = 'genfeed';
export const DISCORD_CHAT_COMMAND_OPTION = 'message';

const BOT_DIRECT_MESSAGES_CONTEXT = 1;
const EPHEMERAL_FLAG = 64;
const MAX_TEXT_LENGTH = 2000;
const MAX_LABEL_LENGTH = 80;
const BUTTONS_PER_ROW = 5;
const MAX_ROWS = 5;
/** An interaction token lasts 15 minutes; this leaves room to send. */
const REPLY_CONTEXT_TTL_SECONDS = 14 * 60;

function senderOf(interaction: DiscordInteraction) {
  return interaction.user ?? interaction.member?.user;
}

function rowsOf(buttons: BotChatButton[], link?: IBotReplyLink) {
  const all: DiscordButton[] = [
    ...buttons.map(({ data, label }) => ({
      custom_id: data,
      label: truncateByCodePoint(label, MAX_LABEL_LENGTH),
      style: 1 as const,
      type: 2 as const,
    })),
    ...(link
      ? [
          {
            label: truncateByCodePoint(link.label, MAX_LABEL_LENGTH),
            style: 5 as const,
            type: 2 as const,
            url: link.url,
          },
        ]
      : []),
  ];
  const rows: DiscordActionRow[] = [];
  for (let at = 0; at < all.length && rows.length < MAX_ROWS; ) {
    rows.push({ components: all.slice(at, at + BUTTONS_PER_ROW), type: 1 });
    at += BUTTONS_PER_ROW;
  }
  return rows;
}

/**
 * Genfeed's Discord app. A person writes with `/genfeed` anywhere the app is
 * installed. Outside the app's direct messages every answer is ephemeral, so
 * only that person sees it and its buttons. An answer that comes after the
 * interaction token expires goes to their direct messages instead.
 */
@Traced()
@Injectable()
export class DiscordChatTransport implements BotChatTransport {
  readonly platform = CredentialPlatform.DISCORD;

  constructor(
    private readonly discordApi: DiscordBotApiService,
    private readonly cacheService: CacheService,
    private readonly logger: LoggerService,
  ) {}

  /** A `/genfeed` command, or null for anything else. */
  readMessage(body: unknown): BotChatMessage | null {
    const interaction = body as DiscordInteraction;
    const sender = senderOf(interaction);
    if (
      interaction?.type !== BotInteractionType.APPLICATION_COMMAND ||
      interaction.data?.name !== DISCORD_CHAT_COMMAND ||
      !interaction.id ||
      !sender?.id
    ) {
      return null;
    }
    const option = interaction.data.options?.find(
      ({ name }) => name === DISCORD_CHAT_COMMAND_OPTION,
    );
    const label = sender.global_name || sender.username;
    return {
      messageId: interaction.id,
      platform: this.platform,
      ...(label ? { remoteLabel: label } : {}),
      remoteUserId: sender.id,
      text: typeof option?.value === 'string' ? option.value.trim() : '',
    };
  }

  readPress(body: unknown): BotChatPress | null {
    const interaction = body as DiscordInteraction;
    const sender = senderOf(interaction);
    if (
      interaction?.type !== BotInteractionType.MESSAGE_COMPONENT ||
      !interaction.id ||
      !sender?.id
    ) {
      return null;
    }
    return {
      data: interaction.data?.custom_id ?? '',
      platform: this.platform,
      pressId: interaction.id,
      remoteUserId: sender.id,
    };
  }

  /**
   * Keeps the interaction's token, which answers in the place the person
   * wrote from. Call it before the interaction is acknowledged.
   */
  async rememberInteraction(
    body: unknown,
  ): Promise<DiscordReplyContext | null> {
    const interaction = body as DiscordInteraction;
    const sender = senderOf(interaction);
    if (!sender?.id || !interaction.token || !interaction.application_id) {
      return null;
    }
    const context: DiscordReplyContext = {
      applicationId: interaction.application_id,
      isPrivate: interaction.context !== BOT_DIRECT_MESSAGES_CONTEXT,
      token: interaction.token,
    };
    const options = { ttl: REPLY_CONTEXT_TTL_SECONDS };
    await Promise.all([
      this.cacheService.set(this.personKey(sender.id), context, options),
      this.cacheService.set(
        this.interactionKey(interaction.id),
        context,
        options,
      ),
    ]);
    return context;
  }

  async sendText(
    remoteUserId: string,
    text: string,
    options: BotChatTextOptions = {},
  ): Promise<void> {
    const rows = rowsOf(options.buttons ?? [], options.link);
    const parts = splitChatText(text, MAX_TEXT_LENGTH);
    await this.deliver(
      remoteUserId,
      parts.map((content, index) => ({
        content,
        ...(index === parts.length - 1 && rows.length > 0
          ? { components: rows }
          : {}),
      })),
    );
  }

  /** The media goes with the message: the result URL is short-lived. */
  async sendMedia(
    remoteUserId: string,
    media: { caption?: string; kind: 'photo' | 'video'; url: string },
  ): Promise<void> {
    const caption = truncateByCodePoint(media.caption ?? '', MAX_TEXT_LENGTH);
    const upload = await downloadDiscordAttachment(
      media.url,
      'generated',
      media.kind === 'photo' ? 'image' : 'video',
    );
    if (!upload) {
      await this.deliver(remoteUserId, [
        {
          content: truncateByCodePoint(
            [caption, media.url].filter(Boolean).join('\n'),
            MAX_TEXT_LENGTH,
          ),
        },
      ]);
      return;
    }
    await this.deliver(
      remoteUserId,
      [
        {
          content: caption,
          ...(media.kind === 'photo'
            ? { embeds: [{ image: { url: `attachment://${upload.name}` } }] }
            : {}),
        },
      ],
      { data: upload.attachment, name: upload.name },
    );
  }

  /** The deferred answer already shows that the app is thinking. */
  async showTyping(): Promise<void> {}

  async acknowledgePress(
    press: BotChatPress,
    notice?: BotChatNotice,
  ): Promise<void> {
    if (!notice?.isOnlyReply) return;
    const context = await this.cacheService.get<DiscordReplyContext>(
      this.interactionKey(press.pressId),
    );
    if (!context) return;
    await this.discordApi.sendFollowup(
      context.applicationId,
      context.token,
      this.inPlace({ content: notice.text }, context),
    );
  }

  async removeButtons(press: BotChatPress): Promise<void> {
    const context = await this.cacheService.get<DiscordReplyContext>(
      this.interactionKey(press.pressId),
    );
    if (!context) return;
    await this.discordApi.editOriginal(context.applicationId, context.token, {
      components: [],
    });
  }

  /**
   * Answers in the place of the person's last interaction while its token
   * lasts, then in their direct messages.
   */
  private async deliver(
    remoteUserId: string,
    messages: DiscordMessage[],
    file?: DiscordFile,
  ): Promise<void> {
    const context = await this.cacheService.get<DiscordReplyContext>(
      this.personKey(remoteUserId),
    );
    let next = 0;
    if (context) {
      try {
        for (; next < messages.length; next += 1) {
          await this.discordApi.sendFollowup(
            context.applicationId,
            context.token,
            this.inPlace(messages[next], context),
            next === messages.length - 1 ? file : undefined,
          );
        }
        return;
      } catch (error: unknown) {
        this.logger.warn('A Discord answer goes to direct messages instead', {
          error,
          service: DiscordChatTransport.name,
        });
      }
    }
    for (; next < messages.length; next += 1) {
      await this.discordApi.sendDirectMessage(
        remoteUserId,
        messages[next],
        next === messages.length - 1 ? file : undefined,
      );
    }
  }

  private inPlace(
    message: DiscordMessage,
    context: DiscordReplyContext,
  ): DiscordMessage {
    return context.isPrivate ? { ...message, flags: EPHEMERAL_FLAG } : message;
  }

  private personKey(remoteUserId: string): string {
    return `bot-chat:discord:reply:${remoteUserId}`;
  }

  private interactionKey(interactionId: string): string {
    return `bot-chat:discord:interaction:${interactionId}`;
  }
}
