import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { BotChatService } from '@api/services/bot-gateway/chat/bot-chat.service';
import { SlackChatTransport } from '@api/services/bot-gateway/chat/slack-chat.transport';
import type { SlackChatAnswer } from '@api/services/bot-gateway/services/slack-chat-events.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const FAILED =
  'Something went wrong, and Genfeed did not get your message. Please send it again.';

/**
 * A person writing to the Genfeed agent in Slack, or pressing one of its
 * buttons. Slack waits 3 seconds for a 200 and then sends the event again,
 * so the work starts once that answer is sent.
 */
@Traced()
@Injectable()
export class SlackChatEventsService {
  constructor(
    private readonly botChat: BotChatService,
    private readonly chat: SlackChatTransport,
    private readonly credentials: CredentialsService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Once a workspace removes the app, every brand that installed it there is
   * disconnected as if from Genfeed: the token goes, the posts stay. False
   * for any other event. A failure answers Slack with an error, so Slack
   * sends the event again.
   */
  async removeInstallation(body: unknown): Promise<boolean> {
    const teamId = this.chat.readUninstall(body);
    if (!teamId) return false;
    // sql-risk-audit: ignore unbounded-read -- Bounded by the brands that installed the app in one Slack workspace.
    // tenant-scope-ignore: Slack signed the removal for this workspace, and its team id names the installations; the event carries no organization
    const installations = await this.prisma.credential.findMany({
      select: { id: true },
      where: { externalId: teamId, isDeleted: false, platform: 'SLACK' },
    });
    for (const { id } of installations) await this.credentials.remove(id);
    this.logger.log('The Slack app was removed from a workspace', {
      disconnected: installations.length,
      service: SlackChatEventsService.name,
    });
    return true;
  }

  /** Null for an event or a press the chat does not handle. */
  async answer(body: unknown): Promise<SlackChatAnswer | null> {
    const press = this.chat.readPress(body);
    if (press) {
      await this.chat.rememberPress(body);
      return { afterReply: () => this.botChat.handlePress(press) };
    }
    const message = this.chat.readMessage(body);
    if (!message) return null;
    const mention = this.chat.readMention(body);
    return {
      afterReply: async () => {
        if (mention) await this.chat.pointToDirectMessages(mention);
        try {
          await this.botChat.handleMessage(message);
        } catch (error: unknown) {
          this.logger.error('A Slack message did not reach the agent', {
            error,
            service: SlackChatEventsService.name,
          });
          await this.chat
            .sendText(message.remoteUserId, FAILED)
            .catch(() => undefined);
        }
      },
    };
  }
}
