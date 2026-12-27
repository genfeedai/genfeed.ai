import {
  DISCORD_ANSWER_TIMEOUT_MS,
  DiscordAnnouncementSenderService,
} from '@api/endpoints/admin/announcements/discord-announcement-sender.service';
import {
  type DiscordSendResult,
  type DiscordSendToChannelEvent,
  REDIS_EVENTS,
} from '@genfeedai/integrations';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';

const announcement = {
  channelId: 'channel-1',
  message: 'Launch day',
  orgId: 'org-1',
};

/** Redis pub/sub with a Discord bot service listening on the other side. */
function setup(bot?: (event: DiscordSendToChannelEvent) => DiscordSendResult) {
  const received: DiscordSendToChannelEvent[] = [];
  const logged: Record<string, unknown>[] = [];
  const listeners: ((data: unknown) => void)[] = [];
  const state = { isBotRunning: true, isConnected: true };
  const answer = (data: unknown) => {
    for (const listener of listeners) listener(data);
  };
  const publisher = {
    publish: async (_channel: string, payload: string) => {
      if (!state.isBotRunning) return 0;
      const event = JSON.parse(payload) as DiscordSendToChannelEvent;
      received.push(event);
      if (bot) answer({ ...bot(event), requestId: event.requestId });
      return 1;
    },
  };
  const redis = {
    getPublisher: () => (state.isConnected ? publisher : null),
    subscribe: async (channel: string, listener: (data: unknown) => void) => {
      expect(channel).toBe(REDIS_EVENTS.DISCORD_SEND_TO_CHANNEL_RESULT);
      listeners.push(listener);
    },
  };
  const sender = new DiscordAnnouncementSenderService(
    createMockLogger({
      error: vi.fn((_message: string, details: Record<string, unknown>) => {
        logged.push(details);
      }),
    }),
    redis as unknown as RedisService,
  );
  return {
    answer,
    listeners,
    logged,
    publisher,
    received,
    redis,
    sender,
    state,
  };
}

describe('DiscordAnnouncementSenderService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports a delivery only from the answer of the bot', async () => {
    const delivered = {
      messageUrl: 'https://discord.test/1',
      status: 'delivered',
    };
    const { logged, received, sender } = setup(
      () => delivered as DiscordSendResult,
    );

    await expect(sender.send(announcement)).resolves.toEqual(delivered);
    expect(received).toEqual([expect.objectContaining(announcement)]);
    expect(logged).toEqual([]);
  });

  it('reports a failed send and logs why', async () => {
    const { logged, sender } = setup(() => ({
      reason: 'Missing Access',
      status: 'failed',
    }));

    await expect(sender.send(announcement)).resolves.toEqual({
      reason: 'Missing Access',
      status: 'failed',
    });
    expect(logged).toEqual([
      expect.objectContaining({ reason: 'Missing Access', status: 'failed' }),
    ]);
  });

  it('is unknown, and sends once, when the bot never answers', async () => {
    vi.useFakeTimers();
    const { logged, received, sender } = setup();

    const result = sender.send(announcement);
    await vi.advanceTimersByTimeAsync(DISCORD_ANSWER_TIMEOUT_MS);

    expect((await result).status).toBe('unknown');
    expect(received).toHaveLength(1);
    expect(logged).toEqual([expect.objectContaining({ status: 'unknown' })]);
  });

  it('ignores the answer to another announcement', async () => {
    vi.useFakeTimers();
    const { answer, sender } = setup();

    const result = sender.send(announcement);
    await vi.advanceTimersByTimeAsync(0);
    answer({ requestId: 'someone-else', status: 'delivered' });
    await vi.advanceTimersByTimeAsync(DISCORD_ANSWER_TIMEOUT_MS);

    expect((await result).status).toBe('unknown');
  });

  it('fails when no bot service is listening', async () => {
    const { sender, state } = setup();
    state.isBotRunning = false;

    await expect(sender.send(announcement)).resolves.toEqual({
      reason: 'The Discord bot service is not running',
      status: 'failed',
    });
  });

  it('fails when Redis is not connected', async () => {
    const { sender, state } = setup();
    state.isConnected = false;

    expect((await sender.send(announcement)).status).toBe('failed');
  });

  it('is unknown when the connection drops while handing the message over', async () => {
    const { publisher, sender } = setup();
    publisher.publish = async () => {
      throw new Error('Connection is closed.');
    };

    await expect(sender.send(announcement)).resolves.toEqual({
      reason: 'Connection is closed.',
      status: 'unknown',
    });
  });

  it('sends nothing until it can hear the answer, then recovers', async () => {
    const { listeners, received, redis, sender } = setup(() => ({
      status: 'delivered',
    }));
    const { subscribe } = redis;
    redis.subscribe = async () => {
      throw new Error('subscribe timed out');
    };

    await expect(sender.send(announcement)).resolves.toEqual({
      reason: 'subscribe timed out',
      status: 'failed',
    });
    expect(received).toEqual([]);

    redis.subscribe = subscribe;
    expect((await sender.send(announcement)).status).toBe('delivered');
    expect((await sender.send(announcement)).status).toBe('delivered');
    expect(listeners).toHaveLength(1);
  });
});
