import type { TelegramGroupStart } from '@api/services/bot-gateway/telegram-update.types';
import {
  TelegramApiError,
  TelegramBotApiService,
} from '@api/services/integrations/telegram/services/telegram-bot-api.service';
import { TelegramGroupLinkService } from '@api/services/integrations/telegram/services/telegram-group-link.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const GROUP_ADMIN_STATUSES: ReadonlySet<string> = new Set([
  'administrator',
  'creator',
]);

/**
 * Finishes connecting a Telegram group to a brand: the group's `/start <code>`
 * proves which brand asked, and Telegram says whether the sender runs the group.
 */
@Traced()
@Injectable()
export class TelegramGroupConnectService {
  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly telegramApi: TelegramBotApiService,
    private readonly groupLinks: TelegramGroupLinkService,
  ) {}

  /** The reply for the group, or null when the message is not ours to answer. */
  async connect(start: TelegramGroupStart): Promise<string | null> {
    // `/start` with anything but a code reaches every bot in the group.
    if (!this.groupLinks.isLinkCode(start.code)) {
      return null;
    }

    // The bot may already sit in groups that belong to others, so only someone
    // who runs this group can attach it to a brand. Checked before the code is
    // spent, so a refusal leaves the link usable.
    const status = await this.senderStatus(start);
    if (!status) {
      return 'Genfeed cannot check who you are in this group. Make Genfeed an admin of the group, then connect it again from Genfeed.';
    }
    if (!GROUP_ADMIN_STATUSES.has(status)) {
      return 'Only a group admin can connect this group to Genfeed.';
    }

    const linked = await this.groupLinks.linkChat(start.code, {
      id: start.chatId,
      title: start.title,
      username: start.username,
    });
    return linked
      ? `Connected. Posts for ${linked.brandLabel || 'your brand'} can now go to this group.`
      : 'This link has expired or was already used. Start again from Genfeed to connect this group.';
  }

  /**
   * The sender's standing in the group, or null when Telegram will not say. A
   * temporary failure is thrown, so Telegram delivers the message again.
   */
  private async senderStatus(
    start: TelegramGroupStart,
  ): Promise<string | null> {
    try {
      const member = await this.telegramApi.getChatMember(
        this.configService.get('TELEGRAM_BOT_TOKEN') ?? '',
        { chatId: start.chatId, userId: start.senderId },
      );
      return member.status;
    } catch (error: unknown) {
      if (!(error instanceof TelegramApiError) || error.isRetryable) {
        throw error;
      }
      this.loggerService.warn('Telegram refused a group membership check', {
        kind: error.kind,
      });
      return null;
    }
  }
}
