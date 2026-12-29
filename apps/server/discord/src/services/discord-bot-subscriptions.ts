import { IntegrationPlatform } from '@genfeedai/contracts';
import {
  type DiscordSendResult,
  type DiscordSendToChannelEvent,
  type DiscordSendToChannelResultEvent,
  INTEGRATION_EVENTS,
  type IntegrationEvent,
  isIntegrationEvent,
  REDIS_EVENTS,
} from '@genfeedai/integrations';
import type { RedisService } from '@libs/redis/redis.service';

interface SubscriptionLogger {
  error(...args: unknown[]): void;
  log(...args: unknown[]): void;
  warn(...args: unknown[]): void;
}

interface DiscordBotSubscriptionHandlers {
  handleIntegrationEvent(event: string, data: IntegrationEvent): Promise<void>;
  sendToChannel(event: DiscordSendToChannelEvent): Promise<DiscordSendResult>;
}

function isDiscordSendToChannelEvent(
  data: unknown,
): data is DiscordSendToChannelEvent {
  return (
    typeof data === 'object' &&
    data !== null &&
    'orgId' in data &&
    'channelId' in data &&
    'message' in data &&
    'requestId' in data &&
    typeof (data as DiscordSendToChannelEvent).orgId === 'string' &&
    typeof (data as DiscordSendToChannelEvent).channelId === 'string' &&
    typeof (data as DiscordSendToChannelEvent).message === 'string' &&
    typeof (data as DiscordSendToChannelEvent).requestId === 'string'
  );
}

/**
 * Owns Discord's Redis subscription lifecycle without owning bot state.
 */
export class DiscordBotSubscriptions {
  private channelEventSubscribed = false;
  private redisSubscribed = false;

  constructor(
    private readonly redisService: RedisService,
    private readonly logger: SubscriptionLogger,
    private readonly handlers: DiscordBotSubscriptionHandlers,
  ) {}

  async subscribe(): Promise<void> {
    await this.subscribeToIntegrationEvents();
    await this.subscribeToChannelEvents();
  }

  async unsubscribe(): Promise<void> {
    if (!this.redisSubscribed) {
      return;
    }

    const results = await Promise.allSettled(
      INTEGRATION_EVENTS.map((event) => this.redisService.unsubscribe(event)),
    );

    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.warn(
          'Failed to unsubscribe from one or more Redis channels',
          result.reason,
        );
      }
    }

    this.redisSubscribed = false;
  }

  private async subscribeToChannelEvents(): Promise<void> {
    if (this.channelEventSubscribed) {
      return;
    }

    await this.redisService.subscribe(
      REDIS_EVENTS.DISCORD_SEND_TO_CHANNEL,
      (data: unknown) => {
        if (!isDiscordSendToChannelEvent(data)) {
          return;
        }
        this.sendAndReport(data).catch((error) =>
          this.logger.error(
            'Failed to handle discord:send-to-channel event',
            error,
          ),
        );
      },
    );

    this.channelEventSubscribed = true;
    this.logger.log('Subscribed to Discord send-to-channel Redis event');
  }

  /** Tells the API what became of the message, so it can record it. */
  private async sendAndReport(event: DiscordSendToChannelEvent): Promise<void> {
    const result = await this.handlers.sendToChannel(event);
    await this.redisService.publish(
      REDIS_EVENTS.DISCORD_SEND_TO_CHANNEL_RESULT,
      {
        ...result,
        requestId: event.requestId,
      } satisfies DiscordSendToChannelResultEvent,
    );
  }

  private async subscribeToIntegrationEvents(): Promise<void> {
    if (this.redisSubscribed) {
      return;
    }

    for (const event of INTEGRATION_EVENTS) {
      await this.redisService.subscribe(event, (data: unknown) => {
        if (
          !isIntegrationEvent(data) ||
          data.platform !== IntegrationPlatform.DISCORD
        ) {
          return;
        }
        this.handlers
          .handleIntegrationEvent(event, data)
          .catch((error) =>
            this.logger.error(
              'Failed to handle Redis integration event',
              error,
            ),
          );
      });
    }

    this.redisSubscribed = true;
    this.logger.log('Subscribed to Discord integration Redis events');
  }
}
