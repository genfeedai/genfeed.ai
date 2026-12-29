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
  SlackBlockActions,
  SlackEventEnvelope,
  SlackMention,
  SlackPressContext,
} from '@api/services/bot-gateway/slack-event.types';
import { CacheService } from '@api/services/cache/cache.service';
import { escapeChatMarkup } from '@api/services/integrations/_shared/chat-markup-escape.util';
import { SlackBotApiService } from '@api/services/integrations/slack/services/slack-bot-api.service';
import type {
  SlackBlock,
  SlackButton,
  SlackChatMessage,
} from '@api/services/integrations/slack/services/slack-bot-api.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import type { IBotReplyLink } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { Injectable } from '@nestjs/common';

/** A section block's text takes at most 3,000 characters. */
const MAX_TEXT_LENGTH = 3000;
const MAX_LABEL_LENGTH = 75;
const MAX_BUTTONS = 25;
/** A `response_url` lasts 30 minutes; this leaves room to answer. */
const PRESS_CONTEXT_TTL_SECONDS = 29 * 60;
const DIRECT_MESSAGE_TTL_SECONDS = 24 * 60 * 60;
const POINTER =
  'Genfeed answers you in your direct messages with the app, where only you see the results.';

function identityOf(remoteUserId: string): { teamId: string; userId: string } {
  const [teamId = '', userId = ''] = remoteUserId.split(':');
  return { teamId, userId };
}

function section(text: string): SlackBlock {
  return { text: { text, type: 'mrkdwn' }, type: 'section' };
}

function buttonsOf(
  buttons: BotChatButton[],
  link?: IBotReplyLink,
): SlackButton[] {
  const all: SlackButton[] = [
    ...buttons.map(({ data, label }, index) => ({
      action_id: `genfeed-${index}`,
      text: {
        text: truncateByCodePoint(label, MAX_LABEL_LENGTH),
        type: 'plain_text' as const,
      },
      type: 'button' as const,
      value: data,
    })),
    ...(link
      ? [
          {
            action_id: 'genfeed-link',
            text: {
              text: truncateByCodePoint(link.label, MAX_LABEL_LENGTH),
              type: 'plain_text' as const,
            },
            type: 'button' as const,
            url: link.url,
          },
        ]
      : []),
  ];
  return all.slice(0, MAX_BUTTONS);
}

/**
 * Slack writes mentions, channels and links as `<…>` and escapes `&`, `<`
 * and `>`. The agent reads the text as the person sees it.
 */
function readableText(text: string, botUserId?: string): string {
  return text
    .replace(
      /<@([A-Z0-9]+)(?:\|([^<>]*))?>/g,
      (_, id: string, name?: string) =>
        id === botUserId ? '' : `@${name || id}`,
    )
    .replace(/<#[A-Z0-9]+(?:\|([^<>]*))?>/g, (_, name?: string) =>
      name ? `#${name}` : '#channel',
    )
    .replace(/<!(here|channel|everyone)(?:\|[^<>]*)?>/g, '@$1')
    .replace(/<((?:https?|mailto):[^<|>]+)(?:\|[^<>]*)?>/g, '$1')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .trim();
}

/**
 * Genfeed's Slack app, in a workspace where a brand installed it. A person
 * writes in the app's direct messages or mentions it in a channel. Every
 * answer goes to their direct messages with the app: Slack drops an
 * ephemeral message when the person is away, so the direct message is the
 * one private place that always gets it.
 */
@Traced()
@Injectable()
export class SlackChatTransport implements BotChatTransport {
  readonly platform = CredentialPlatform.SLACK;

  constructor(
    private readonly slackApi: SlackBotApiService,
    private readonly cacheService: CacheService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * A person's message to the app, or null for anything else: the app's own
   * messages, edits and other subtypes, and guests from another workspace,
   * whose account Genfeed cannot name.
   */
  readMessage(body: unknown): BotChatMessage | null {
    const envelope = body as SlackEventEnvelope;
    const event = envelope?.event;
    if (
      envelope?.type !== 'event_callback' ||
      !envelope.team_id ||
      !envelope.event_id ||
      !event?.user ||
      event.bot_id ||
      event.subtype ||
      (event.user_team && event.user_team !== envelope.team_id)
    ) {
      return null;
    }
    const isDirectMessage =
      event.type === 'message' && event.channel_type === 'im';
    const isMention =
      event.type === 'app_mention' && !event.channel?.startsWith('D');
    if (!isDirectMessage && !isMention) return null;
    const botUserId = envelope.authorizations?.find(
      ({ is_bot }) => is_bot,
    )?.user_id;
    return {
      messageId: envelope.event_id,
      platform: this.platform,
      remoteUserId: `${envelope.team_id}:${event.user}`,
      text: readableText(event.text ?? '', botUserId),
    };
  }

  /**
   * The workspace that removed the app, or null for anything else. Slack
   * sends `app_uninstalled` and `tokens_revoked` in either order; a revoked
   * person's own token leaves the app's bot token, so the app stays.
   */
  readUninstall(body: unknown): string | null {
    const envelope = body as SlackEventEnvelope;
    const event = envelope?.event;
    if (envelope?.type !== 'event_callback' || !envelope.team_id) return null;
    const isUninstalled =
      event?.type === 'app_uninstalled' ||
      (event?.type === 'tokens_revoked' && Boolean(event.tokens?.bot?.length));
    return isUninstalled ? envelope.team_id : null;
  }

  /** The channel of a mention, which gets a pointer to the direct messages. */
  readMention(body: unknown): SlackMention | null {
    const envelope = body as SlackEventEnvelope;
    const event = envelope?.event;
    if (event?.type !== 'app_mention' || !event.channel) return null;
    const message = this.readMessage(body);
    return message
      ? { channel: event.channel, remoteUserId: message.remoteUserId }
      : null;
  }

  readPress(body: unknown): BotChatPress | null {
    const payload = body as SlackBlockActions;
    const teamId = payload?.team?.id ?? payload?.user?.team_id;
    const value = payload?.actions?.[0]?.value;
    if (
      payload?.type !== 'block_actions' ||
      !payload.trigger_id ||
      !payload.user?.id ||
      !teamId ||
      // A link button comes back too, with no value; it needs no answer.
      typeof value !== 'string'
    ) {
      return null;
    }
    return {
      data: value,
      platform: this.platform,
      pressId: payload.trigger_id,
      remoteUserId: `${teamId}:${payload.user.id}`,
    };
  }

  /** Keeps where the press is answered. Call it before acknowledging it. */
  async rememberPress(body: unknown): Promise<void> {
    const payload = body as SlackBlockActions;
    if (!payload?.trigger_id || !payload.response_url) return;
    const context: SlackPressContext = {
      blocks: (payload.message?.blocks ?? []).filter(
        ({ type }) => type !== 'actions',
      ),
      responseUrl: payload.response_url,
      text: payload.message?.text ?? '',
    };
    await this.cacheService.set(this.pressKey(payload.trigger_id), context, {
      ttl: PRESS_CONTEXT_TTL_SECONDS,
    });
  }

  /** Tells a person who mentioned the app where its answer is; best effort. */
  async pointToDirectMessages(mention: SlackMention): Promise<void> {
    const { userId } = identityOf(mention.remoteUserId);
    try {
      const botToken = await this.botTokenOf(mention.remoteUserId);
      await this.slackApi.postEphemeral(botToken, mention.channel, userId, {
        text: POINTER,
      });
    } catch (error: unknown) {
      this.logger.warn('A Slack mention got no pointer to the direct message', {
        error,
        service: SlackChatTransport.name,
      });
    }
  }

  async sendText(
    remoteUserId: string,
    text: string,
    options: BotChatTextOptions = {},
  ): Promise<void> {
    const buttons = buttonsOf(options.buttons ?? [], options.link);
    const parts = splitChatText(escapeChatMarkup(text), MAX_TEXT_LENGTH);
    await this.deliver(
      remoteUserId,
      parts.map((part, index) => ({
        blocks: [
          section(part),
          ...(index === parts.length - 1 && buttons.length > 0
            ? [{ elements: buttons, type: 'actions' as const }]
            : []),
        ],
        text: part,
      })),
    );
  }

  /** Slack fetches the image from the result URL; a video goes as its link. */
  async sendMedia(
    remoteUserId: string,
    media: { caption?: string; kind: 'photo' | 'video'; url: string },
  ): Promise<void> {
    const caption = truncateByCodePoint(
      escapeChatMarkup(media.caption ?? ''),
      MAX_TEXT_LENGTH,
    );
    const blocks: SlackBlock[] =
      media.kind === 'photo'
        ? [
            ...(caption ? [section(caption)] : []),
            {
              alt_text: caption || 'Genfeed result',
              image_url: media.url,
              type: 'image',
            },
          ]
        : [
            section(
              [caption, `<${media.url}|Open the video>`]
                .filter(Boolean)
                .join('\n'),
            ),
          ];
    await this.deliver(remoteUserId, [{ blocks, text: caption || media.url }]);
  }

  /** Slack shows no typing for an app. */
  async showTyping(): Promise<void> {}

  async acknowledgePress(
    press: BotChatPress,
    notice?: BotChatNotice,
  ): Promise<void> {
    if (!notice?.isOnlyReply) return;
    const context = await this.cacheService.get<SlackPressContext>(
      this.pressKey(press.pressId),
    );
    if (!context) return;
    await this.slackApi.respond(context.responseUrl, {
      replace_original: false,
      response_type: 'ephemeral',
      text: notice.text,
    });
  }

  async removeButtons(press: BotChatPress): Promise<void> {
    const context = await this.cacheService.get<SlackPressContext>(
      this.pressKey(press.pressId),
    );
    if (!context) return;
    await this.slackApi.respond(context.responseUrl, {
      blocks: context.blocks,
      replace_original: true,
      text: context.text,
    });
  }

  private async deliver(
    remoteUserId: string,
    messages: SlackChatMessage[],
  ): Promise<void> {
    const { userId } = identityOf(remoteUserId);
    const botToken = await this.botTokenOf(remoteUserId);
    const channel = await this.directMessageOf(botToken, remoteUserId, userId);
    for (const message of messages) {
      await this.slackApi.postMessage(botToken, channel, message);
    }
  }

  private async directMessageOf(
    botToken: string,
    remoteUserId: string,
    userId: string,
  ): Promise<string> {
    const key = `bot-chat:slack:dm:${remoteUserId}`;
    const cached = await this.cacheService.get<string>(key);
    if (cached) return cached;
    const channel = await this.slackApi.openDirectMessage(botToken, userId);
    await this.cacheService.set(key, channel, {
      ttl: DIRECT_MESSAGE_TTL_SECONDS,
    });
    return channel;
  }

  /**
   * The bot token of the person's own organization in their workspace. Several
   * organizations can connect one workspace, so a linked person is answered
   * only through a connection of the organization they linked to, never
   * through another one's. A person who is not linked yet is only ever sent
   * the link prompt, and no organization is known, so any connection in the
   * workspace sends it.
   */
  private async botTokenOf(remoteUserId: string): Promise<string> {
    const { teamId } = identityOf(remoteUserId);
    // tenant-scope-ignore: the verified chat identity is what names the organization; at most one live link exists per identity
    const link = await this.prisma.botAccountLink.findFirst({
      select: { organizationId: true },
      where: {
        isDeleted: false,
        platform: 'SLACK',
        remoteUserId,
        revokedAt: null,
      },
    });
    // tenant-scope-ignore: Slack signed the event for this workspace; the person's link names the organization, and an unlinked person has none yet
    const credential = await this.prisma.credential.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: { accessToken: true },
      where: {
        accessToken: { not: null },
        externalId: teamId,
        isConnected: true,
        isDeleted: false,
        platform: 'SLACK',
        ...(link ? { organizationId: link.organizationId } : {}),
      },
    });
    if (!credential?.accessToken) {
      throw new Error(
        link
          ? 'The organization this Slack account is linked to has no Slack connection in this workspace; reconnect Slack from a brand'
          : 'No brand has installed the Slack app in this workspace',
      );
    }
    return EncryptionUtil.decrypt(credential.accessToken);
  }

  private pressKey(pressId: string): string {
    return `bot-chat:slack:press:${pressId}`;
  }
}
