import { escapeChatMarkup } from '@api/services/integrations/_shared/chat-markup-escape.util';
import { DiscordWebhookService } from '@api/services/integrations/discord/services/discord-webhook.service';
import { SlackService } from '@api/services/integrations/slack/services/slack.service';
import { TelegramBotApiService } from '@api/services/integrations/telegram/services/telegram-bot-api.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { CredentialPlatform } from '@genfeedai/contracts';
import { resolveChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts';
import { readChannelSettingString } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { Injectable } from '@nestjs/common';

/** What an edit of a chat message needs from the stored post. */
export interface ChatMessageToEdit {
  credentialId: string | null;
  description: string;
  externalId: string | null;
  /** The message carries a photo or video, so its text is a caption. */
  hasMedia: boolean;
  targetSettings: unknown;
}

/** `<webhook id>/<webhook token>`, as stored when a channel is connected. */
const DISCORD_WEBHOOK_PATH_PATTERN = /^\d+\/[\w-]+$/;

/**
 * The network calls that edit a message already sent to Slack, Telegram or
 * Discord, with the account it was sent from. Throws when the network refuses,
 * so the caller leaves Genfeed's copy unchanged.
 */
@Traced()
@Injectable()
export class ChatMessageEditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly slackService: SlackService,
    private readonly telegramBotApi: TelegramBotApiService,
    private readonly discordWebhook: DiscordWebhookService,
    private readonly configService: ConfigService,
  ) {}

  async editSlack(
    organizationId: string,
    post: ChatMessageToEdit,
  ): Promise<void> {
    const credential = await this.findCredentialSecret(
      organizationId,
      post.credentialId,
    );
    const channelId = readChannelSettingString(
      resolveChannelTargetSettings(
        CredentialPlatform.SLACK,
        post.targetSettings,
      ),
      'channelId',
    );
    if (!credential || !channelId || !post.externalId) {
      throw new Error('Slack workspace token, channel or message not found');
    }
    await this.slackService.updateMessage(credential, {
      channelId,
      text: escapeChatMarkup(htmlToText(post.description)),
      ts: post.externalId,
    });
  }

  /** The connected group is the credential's identity; the platform bot edits. */
  async editTelegram(
    organizationId: string,
    post: ChatMessageToEdit,
  ): Promise<void> {
    const credential = post.credentialId
      ? await this.prisma.credential.findFirst({
          select: { externalId: true },
          where: scopedWhere(organizationId, { id: post.credentialId }),
        })
      : null;
    const botToken = this.configService.get('TELEGRAM_BOT_TOKEN');
    if (!credential?.externalId || !botToken || !post.externalId) {
      throw new Error('Telegram group, bot token or message not found');
    }
    await this.telegramBotApi.edit(String(botToken), {
      chatId: credential.externalId,
      hasMedia: post.hasMedia,
      messageId: post.externalId,
      text: escapeChatMarkup(htmlToText(post.description)),
    });
  }

  /** The webhook the message was posted through is the credential's token. */
  async editDiscord(
    organizationId: string,
    post: ChatMessageToEdit,
  ): Promise<void> {
    const webhookPath = await this.findCredentialSecret(
      organizationId,
      post.credentialId,
    );
    if (
      !webhookPath ||
      !DISCORD_WEBHOOK_PATH_PATTERN.test(webhookPath) ||
      !post.externalId
    ) {
      throw new Error('Discord webhook or message not found');
    }
    await this.discordWebhook.edit(
      webhookPath,
      post.externalId,
      htmlToText(post.description),
    );
  }

  /** The decrypted token of a credential, or null when it has none. */
  private async findCredentialSecret(
    organizationId: string,
    credentialId: string | null,
  ): Promise<string | null> {
    if (!credentialId) return null;
    const credential = await this.prisma.credential.findFirst({
      select: { accessToken: true },
      where: scopedWhere(organizationId, { id: credentialId }),
    });
    return credential?.accessToken
      ? EncryptionUtil.decrypt(credential.accessToken)
      : null;
  }
}
