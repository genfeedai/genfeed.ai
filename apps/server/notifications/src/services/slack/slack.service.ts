import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@notifications/config/config.service';
import type { ChatPostMessageArguments } from '@slack/web-api';
import { WebClient } from '@slack/web-api';

// `@slack/web-api` re-exports `ChatPostMessageArguments` (a union over
// `ChannelAndText | ChannelAndBlocks | ...`) but not the `Block`/`KnownBlock`
// element types from `@slack/types` directly. Extract the `blocks`-bearing
// union member to get the element type without adding a new dependency.
type ChannelAndBlocksArguments = Extract<
  ChatPostMessageArguments,
  { blocks: unknown }
>;
type SlackBlock = ChannelAndBlocksArguments['blocks'][number];

// The API's delivery worker gives up on this service after 10s and replays the
// message, so one request has to end before that.
const SLACK_REQUEST_TIMEOUT_MS = 8_000;

@Injectable()
export class SlackService {
  private readonly context = { service: SlackService.name };
  private client: WebClient | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
  ) {
    this.initClient();
  }

  private initClient(): void {
    const token = this.configService.get('SLACK_NOTIFICATION_BOT_TOKEN');

    if (typeof token !== 'string' || !token) {
      this.loggerService.log(
        'Slack notification bot not configured - skipping initialization',
        this.context,
      );
      return;
    }

    try {
      // By default the client waits forever, retries for about 30 minutes and
      // sleeps through rate limits, so a replayed send could post twice.
      this.client = new WebClient(token, {
        rejectRateLimitedCalls: true,
        retryConfig: { retries: 0 },
        timeout: SLACK_REQUEST_TIMEOUT_MS,
      });
      this.loggerService.log(
        'Slack notification client initialized',
        this.context,
      );
    } catch (error: unknown) {
      this.loggerService.error(
        'Failed to initialize Slack client',
        error,
        this.context,
      );
    }
  }

  public async sendMessage(
    channelId: string,
    text: string,
    blocks?: SlackBlock[],
  ): Promise<boolean> {
    const url = `${SlackService.name} ${CallerUtil.getCallerName()}`;

    if (!this.client) {
      this.loggerService.warn(`${url} Client not initialized`, this.context);
      return false;
    }

    try {
      await this.client.chat.postMessage({
        blocks,
        channel: channelId,
        text,
      });
      return true;
    } catch (error: unknown) {
      this.loggerService.error(
        `${url} Failed to send message to ${channelId}`,
        error,
        this.context,
      );
      throw error;
    }
  }
}
