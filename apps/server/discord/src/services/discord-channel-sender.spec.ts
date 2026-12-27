import { sendDiscordChannelMessage } from '@discord/services/discord-channel-sender';
import { BaseGuildTextChannel, type Client } from 'discord.js';

type LogLine = { args: unknown[]; level: 'error' | 'log' | 'warn' };

/** Logger that keeps the operator-facing lines the sender writes. */
function createLogger() {
  const lines: LogLine[] = [];
  const record =
    (level: LogLine['level']) =>
    (...args: unknown[]) => {
      lines.push({ args, level });
    };
  return {
    lines,
    logger: {
      error: record('error'),
      log: record('log'),
      warn: record('warn'),
    },
  };
}

type SentMessage = { content: string; enforceNonce: boolean; nonce: string };

/** A guild text channel that records what was posted to it. */
function createTextChannel(sendError?: Error) {
  const sent: SentMessage[] = [];
  const channel = Object.assign(Object.create(BaseGuildTextChannel.prototype), {
    guildId: 'guild-1',
    send: async (message: SentMessage) => {
      if (sendError) throw sendError;
      sent.push(message);
      return { id: `msg-${sent.length}` };
    },
  });
  return { channel, sent };
}

const event = {
  channelId: 'ch-1',
  message: 'hello',
  orgId: 'org-1',
  requestId: '0f8fad5b-d9cb-469f-a165-70867728950e',
};

async function send(fetchChannel: () => Promise<unknown>) {
  const { lines, logger } = createLogger();
  const client = { channels: { fetch: fetchChannel } } as unknown as Client;
  const result = await sendDiscordChannelMessage(client, event, logger);
  return { lines, result };
}

describe('sendDiscordChannelMessage', () => {
  it('reports a delivered message with its link', async () => {
    const { channel, sent } = createTextChannel();

    const { lines, result } = await send(async () => channel);

    expect(result).toEqual({
      messageUrl: 'https://discord.com/channels/guild-1/ch-1/msg-1',
      status: 'delivered',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.content).toBe('hello');
    expect(lines).toEqual([expect.objectContaining({ level: 'log' })]);
  });

  it('marks the message so Discord drops a repeat of the same request', async () => {
    const { channel, sent } = createTextChannel();

    await send(async () => channel);
    await send(async () => channel);

    expect(sent[0]?.enforceNonce).toBe(true);
    // Discord refuses a longer nonce.
    expect(sent[0]?.nonce).toHaveLength(25);
    expect(sent[1]?.nonce).toBe(sent[0]?.nonce);
  });

  it.each([
    ['does not exist', null],
    ['is not a guild text channel', { id: 'ch-1', type: 2 }],
  ])('fails without posting when the channel %s', async (_case, channel) => {
    const { lines, result } = await send(async () => channel);

    expect(result).toEqual({
      reason: 'Channel ch-1 not found or not a text channel',
      status: 'failed',
    });
    expect(lines).toEqual([expect.objectContaining({ level: 'warn' })]);
  });

  it('fails when the bot cannot open the channel', async () => {
    const error = new Error('Missing Access');

    const { lines, result } = await send(async () => {
      throw error;
    });

    expect(result).toEqual({ reason: 'Missing Access', status: 'failed' });
    expect(lines).toEqual([
      {
        args: [expect.stringContaining('channel ch-1'), error],
        level: 'error',
      },
    ]);
  });

  it.each([
    ['refuses the message', { status: 403 }, 'failed'],
    ['has a server error', { status: 502 }, 'unknown'],
    ['does not answer in time', { name: 'AbortError' }, 'unknown'],
  ])('when Discord %s', async (_case, details, status) => {
    const error = Object.assign(new Error('Cannot send'), details);
    const { channel } = createTextChannel(error);

    const { lines, result } = await send(async () => channel);

    expect(result).toEqual({ reason: 'Cannot send', status });
    expect(lines).toEqual([
      {
        args: [expect.stringContaining('channel ch-1'), error],
        level: 'error',
      },
    ]);
  });
});
