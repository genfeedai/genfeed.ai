import { EventEmitter } from 'node:events';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime imports
import { LoggerService } from '@libs/logger/logger.service';
import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import Redis from 'ioredis';
import {
  buildIoRedisClientOptions,
  parseRedisConnection,
  redisReconnectBackoff,
} from './redis-connection.utils';

@Injectable()
export class RedisService
  extends EventEmitter
  implements OnModuleInit, OnModuleDestroy
{
  private static readonly CONNECT_TIMEOUT_MS = 3_000;
  private static readonly SUBSCRIBE_TIMEOUT_MS = 5_000;
  private readonly context = { service: RedisService.name };
  private publisher!: Redis;
  private subscriber!: Redis;
  private handlers: Map<string, ((message: unknown) => void)[]> = new Map();
  private isInitialized = false;
  private pendingSubscriptions: Array<{
    channel: string;
    handler?: (message: unknown) => void;
  }> = [];

  constructor(
    @Inject('ConfigService')
    private readonly configService: {
      get: (key: string) => string | undefined;
    }, // App-specific ConfigService
    private readonly logger: LoggerService,
  ) {
    super();
  }

  async onModuleInit() {
    const redisUrl = this.configService.get('REDIS_URL');
    if (!redisUrl) {
      this.logger.warn(
        'REDIS_URL not configured - Redis features disabled',
        this.context,
      );
      return;
    }

    const config = parseRedisConnection(this.configService);
    const clientOptions = buildIoRedisClientOptions(config, {
      connectTimeout: RedisService.CONNECT_TIMEOUT_MS,
      // Callers fail open: while Redis is down a command errors at once rather
      // than queueing behind the reconnect.
      enableOfflineQueue: false,
      // A failed first connection leaves Redis disabled (see the catch below),
      // so do not keep retrying then. Once connected, never stop: a stopped
      // client stays dead until restart, and every cache read fails with
      // "Connection is closed" long after Redis is back.
      retryStrategy: (retries) =>
        this.isInitialized ? redisReconnectBackoff(retries) : null,
    });

    try {
      this.publisher = new Redis(clientOptions);
      this.publisher.on('error', (err) =>
        this.logger.error('Redis Publisher Error', err, this.context),
      );

      this.subscriber = new Redis(clientOptions);
      this.subscriber.on('error', (err) =>
        this.logger.error('Redis Subscriber Error', err, this.context),
      );
      this.subscriber.on('message', (channel: string, message: string) => {
        // Emit for EventEmitter listeners
        this.emit('message', channel, message);
        // Call specific handlers
        const handlers = this.handlers.get(channel);
        if (!handlers?.length) {
          return;
        }
        let parsedMessage: unknown;
        try {
          parsedMessage = JSON.parse(message);
        } catch (error: unknown) {
          this.logger.error(
            `Failed to parse Redis pub/sub message on channel ${channel}`,
            error,
            this.context,
          );
          return;
        }
        for (const h of handlers) {
          h(parsedMessage);
        }
      });

      await Promise.all([
        this.withTimeout(
          this.publisher.connect(),
          RedisService.CONNECT_TIMEOUT_MS,
          'Redis publisher connection timeout',
        ),
        this.withTimeout(
          this.subscriber.connect(),
          RedisService.CONNECT_TIMEOUT_MS,
          'Redis subscriber connection timeout',
        ),
      ]);

      this.logger.log('Redis clients connected successfully', this.context);
      if (config.tls) {
        this.logger.log('Redis TLS enabled', this.context);
      }
      this.isInitialized = true;

      for (const { channel, handler } of this.pendingSubscriptions) {
        await this.subscribeInternal(channel, handler);
      }
      this.pendingSubscriptions = [];
    } catch (error) {
      this.logger.warn(
        `Redis connection failed - features disabled: ${(error as Error).message}`,
        this.context,
      );
    }
  }

  async onModuleDestroy() {
    await Promise.all([this.publisher?.quit(), this.subscriber?.quit()]);
    this.logger.log('Redis clients disconnected', this.context);
  }

  async publish(channel: string, message: unknown) {
    if (!this.isInitialized) {
      this.logger.warn(
        `Cannot publish to ${channel}: Redis not initialized — skipping (offline mode)`,
        this.context,
      );
      return;
    }

    const payload = JSON.stringify(message);
    await this.publisher.publish(channel, payload);
    this.logger.debug(`Published to ${channel}: ${payload}`, this.context);
  }

  /**
   * Queue several PUBLISH commands on one ioredis pipeline and flush them in
   * a single round trip, instead of awaiting each `publish()` sequentially.
   * Order is preserved — ioredis pipelines execute queued commands in the
   * order they were added, and PUBLISH ordering within a single connection
   * is FIFO — so callers that need message N to arrive before message N+1
   * (e.g. a trailing token batch before the `agent:done` event) can still
   * rely on ordering while paying for one network round trip instead of N.
   * No-ops (same as `publish()`) when Redis is not initialized.
   */
  async publishBatch(
    entries: Array<{ channel: string; message: unknown }>,
  ): Promise<void> {
    if (entries.length === 0) {
      return;
    }
    if (entries.length === 1) {
      await this.publish(entries[0].channel, entries[0].message);
      return;
    }
    if (!this.isInitialized) {
      this.logger.warn(
        `Cannot publish batch of ${entries.length}: Redis not initialized — skipping (offline mode)`,
        this.context,
      );
      return;
    }

    const pipeline = this.publisher.pipeline();
    for (const entry of entries) {
      pipeline.publish(entry.channel, JSON.stringify(entry.message));
    }
    await pipeline.exec();
    this.logger.debug(
      `Published batch of ${entries.length} messages via pipeline`,
      this.context,
    );
  }

  async subscribe(channel: string, handler?: (message: unknown) => void) {
    if (!this.isInitialized) {
      // Queue the subscription for later
      this.pendingSubscriptions.push({ channel, handler });
      this.logger.log(
        `Queued subscription to channel: ${channel} (Redis not yet initialized)`,
      );
      return;
    }
    await this.subscribeInternal(channel, handler);
  }

  private async subscribeInternal(
    channel: string,
    handler?: (message: unknown) => void,
  ) {
    if (!this.handlers.has(channel)) {
      this.handlers.set(channel, []);
      try {
        await this.withTimeout(
          this.subscriber.subscribe(channel),
          RedisService.SUBSCRIBE_TIMEOUT_MS,
          `Redis subscribe to ${channel} timed out after ${RedisService.SUBSCRIBE_TIMEOUT_MS}ms`,
        );
      } catch (error) {
        this.handlers.delete(channel);
        throw error;
      }
      this.logger.log(`Subscribed to channel: ${channel}`, this.context);
    }
    if (handler) {
      this.handlers.get(channel)?.push(handler);
    }
  }

  async unsubscribe(channel: string) {
    await this.subscriber.unsubscribe(channel);
    this.handlers.delete(channel);
    this.logger.log(`Unsubscribed from channel: ${channel}`, this.context);
  }

  /**
   * True when Redis was connected and a client has since been closed for good
   * (ioredis status `end`). Such a client never recovers, so a task in this
   * state must report unhealthy and be replaced. A client that is only
   * reconnecting (`reconnecting`) is not closed, and a Redis that was never
   * reachable keeps the feature disabled instead. Reads in-memory state only.
   */
  hasClosedConnection(): boolean {
    return (
      this.isInitialized &&
      [this.publisher, this.subscriber].some(
        (client) => client?.status === 'end',
      )
    );
  }

  /**
   * Get the raw publisher client for direct Redis commands (sorted sets, etc.)
   * Returns null if Redis is not initialized.
   */
  getPublisher(): Redis | null {
    if (!this.isInitialized) {
      return null;
    }
    return this.publisher;
  }

  private async withTimeout<T>(
    operation: Promise<T>,
    timeoutMs: number,
    timeoutMessage: string,
  ): Promise<T> {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    try {
      return await Promise.race([
        operation,
        new Promise<never>((_resolve, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error(timeoutMessage)),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }
}
