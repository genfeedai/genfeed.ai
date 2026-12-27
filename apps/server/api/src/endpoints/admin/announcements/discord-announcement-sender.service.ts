import { randomUUID } from 'node:crypto';
import {
  type DiscordSendResult,
  type DiscordSendToChannelEvent,
  type DiscordSendToChannelResultEvent,
  REDIS_EVENTS,
} from '@genfeedai/integrations';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable } from '@nestjs/common';

/** Shorter than the browser's 30 second limit, so the admin sees the answer. */
export const DISCORD_ANSWER_TIMEOUT_MS = 20_000;

/**
 * Asks the Discord bot service to post an announcement and waits for its
 * answer. Never sends twice: without an answer the result is `unknown`.
 */
@Traced()
@Injectable()
export class DiscordAnnouncementSenderService {
  private readonly waiting = new Map<
    string,
    (result: DiscordSendResult) => void
  >();
  private listening?: Promise<void>;

  constructor(
    private readonly loggerService: LoggerService,
    private readonly redisService: RedisService,
  ) {}

  async send(
    message: Omit<DiscordSendToChannelEvent, 'requestId'>,
  ): Promise<DiscordSendResult> {
    const result = await this.request({ ...message, requestId: randomUUID() });
    if (result.status !== 'delivered') {
      this.loggerService.error('Announcement not confirmed by Discord', {
        channelId: message.channelId,
        organizationId: message.orgId,
        reason: result.reason,
        status: result.status,
      });
    }
    return result;
  }

  private async request(
    event: DiscordSendToChannelEvent,
  ): Promise<DiscordSendResult> {
    const publisher = this.redisService.getPublisher();
    if (!publisher) {
      return { reason: 'Redis is not connected', status: 'failed' };
    }
    try {
      await this.listen();
    } catch (error: unknown) {
      return { reason: getErrorMessage(error), status: 'failed' };
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = new Promise<DiscordSendResult>((resolve) => {
      this.waiting.set(event.requestId, resolve);
      timer = setTimeout(
        () =>
          resolve({
            reason: 'The Discord bot service did not answer in time',
            status: 'unknown',
          }),
        DISCORD_ANSWER_TIMEOUT_MS,
      );
    });

    try {
      const receivers = await publisher.publish(
        REDIS_EVENTS.DISCORD_SEND_TO_CHANNEL,
        JSON.stringify(event),
      );
      if (receivers === 0) {
        return {
          reason: 'The Discord bot service is not running',
          status: 'failed',
        };
      }
      return await answer;
    } catch (error: unknown) {
      // The connection can drop after Redis already passed the message on.
      return { reason: getErrorMessage(error), status: 'unknown' };
    } finally {
      clearTimeout(timer);
      this.waiting.delete(event.requestId);
    }
  }

  /** Every API instance hears every answer and keeps only its own. */
  private listen(): Promise<void> {
    this.listening ??= this.redisService
      .subscribe(REDIS_EVENTS.DISCORD_SEND_TO_CHANNEL_RESULT, (data) => {
        const { requestId, ...result } =
          data as DiscordSendToChannelResultEvent;
        this.waiting.get(requestId)?.(result);
      })
      .catch((error: unknown) => {
        this.listening = undefined;
        throw error;
      });
    return this.listening;
  }
}
