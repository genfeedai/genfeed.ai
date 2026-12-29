import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import type {
  BotDocument,
  BotTarget,
} from '@api/collections/bots/schemas/bot.schema';
import { BotsLivestreamDeliveryService } from '@api/collections/bots/services/bots-livestream-delivery.service';
import { YoutubeMemberApprovalRequiredException } from '@api/publish-approvals/youtube-member-approval';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { ActionOrigin } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** What reached Google and Twitch, and what Google answers. */
const outside = vi.hoisted(() => ({
  broadcasts: [] as Array<{ snippet?: { liveChatId?: string } }>,
  lookups: [] as Array<{ account: unknown; query: unknown }>,
  posts: [] as Array<{ body: unknown; headers: unknown; url: string }>,
}));

vi.unmock('@genfeedai/prisma');
vi.mock('axios', () => ({
  default: {
    post: async (url: string, body: unknown, options: { headers: unknown }) => {
      outside.posts.push({ body, headers: options.headers, url });
      return { data: {} };
    },
  },
}));
vi.mock('@googleapis/youtube', () => ({
  youtube: ({ auth }: { auth: { _clientId?: string; credentials: Row } }) => ({
    liveBroadcasts: {
      list: async (query: unknown) => {
        outside.lookups.push({
          account: { client: auth._clientId, ...auth.credentials },
          query,
        });
        return { data: { items: outside.broadcasts } };
      },
    },
  }),
}));

const YOUTUBE_URL =
  'https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet';

const config = (values: Record<string, string>) =>
  asConfigService({ get: (key: string) => values[key] });
const CONFIG = {
  GOOGLE_OAUTH_CLIENT_ID: 'google-oauth-client-id',
  GOOGLE_OAUTH_CLIENT_SECRET: 'google-oauth-client-secret',
  TWITCH_CLIENT_ID: 'twitch-client-id',
  YOUTUBE_REDIRECT_URI: 'https://genfeed.ai/oauth/youtube/callback',
};

/** A bot row as the delivery receives it: scalar keys, no loaded relations. */
const bot = { brandId: 'brand-1', organizationId: 'org-1' } as BotDocument;
const youtubeTarget = {
  channelId: 'youtube-channel-id',
  credentialId: 'youtube-account',
  liveChatId: 'configured-chat',
  platform: 'youtube',
} as BotTarget;
const twitchTarget = {
  channelId: 'broadcaster-id',
  credentialId: 'twitch-account',
  platform: 'twitch',
  senderId: 'sender-id',
} as BotTarget;

const tables = () => {
  const stored = createInMemoryTables();
  for (const [id, platform] of [
    ['youtube-account', 'YOUTUBE'],
    ['twitch-account', 'TWITCH'],
  ])
    stored.insert('credential', {
      accessToken: EncryptionUtil.encrypt(`${id}-access`),
      brandId: 'brand-1',
      externalId: `${id}-external`,
      id,
      isConnected: true,
      organizationId: 'org-1',
      platform,
      refreshToken: EncryptionUtil.encrypt(`${id}-refresh`),
    });
  return stored;
};

let stored: ReturnType<typeof tables>;

const serviceWith = (values: Record<string, string> = CONFIG) =>
  new BotsLivestreamDeliveryService(
    config(values),
    createInMemoryPrisma(stored) as PrismaService,
  );
const account = (id: string): Row =>
  stored.table('credential').find((row) => row.id === id) as Row;
/** A message a member sent from the livestream page. */
const deliver = (
  target: BotTarget,
  message: string,
  from: BotDocument = bot,
  values?: Record<string, string>,
) =>
  runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
    serviceWith(values).deliverMessage(from, target, message),
  );

describe('BotsLivestreamDeliveryService', () => {
  beforeEach(() => {
    stored = tables();
    outside.broadcasts = [{ snippet: { liveChatId: 'active-chat' } }];
    outside.lookups = [];
    outside.posts = [];
  });

  it('posts to the configured YouTube live chat with the decrypted token', async () => {
    const result = await deliver(youtubeTarget, 'Ship it live');

    expect(result).toEqual({ resolvedTargetId: 'configured-chat' });
    expect(outside.lookups).toEqual([]);
    expect(outside.posts).toEqual([
      {
        body: {
          snippet: {
            liveChatId: 'configured-chat',
            textMessageDetails: { messageText: 'Ship it live' },
            type: 'textMessageEvent',
          },
        },
        headers: { Authorization: 'Bearer youtube-account-access' },
        url: YOUTUBE_URL,
      },
    ]);
  });

  it("finds the account's active YouTube live chat when the target names none", async () => {
    outside.broadcasts = [
      { snippet: {} },
      { snippet: { liveChatId: 'active-chat' } },
    ];

    const result = await deliver(
      { ...youtubeTarget, liveChatId: undefined },
      'Ask the audience',
    );

    expect(result).toEqual({ resolvedTargetId: 'active-chat' });
    expect(outside.lookups).toEqual([
      {
        account: {
          access_token: 'youtube-account-access',
          client: 'google-oauth-client-id',
          refresh_token: 'youtube-account-refresh',
        },
        query: {
          broadcastStatus: 'active',
          mine: true,
          part: ['snippet', 'status'],
        },
      },
    ]);
    expect(outside.posts).toMatchObject([
      { body: { snippet: { liveChatId: 'active-chat' } } },
    ]);
  });

  it('sends nothing when the YouTube account is not live', async () => {
    outside.broadcasts = [];

    await expect(
      deliver({ ...youtubeTarget, liveChatId: undefined }, 'No chat'),
    ).rejects.toThrow('No active YouTube live chat could be resolved');
    expect(outside.posts).toEqual([]);
  });

  it("posts to the broadcaster's Twitch chat as the configured sender", async () => {
    const result = await deliver(twitchTarget, 'Drop the link');

    expect(result).toEqual({ resolvedTargetId: 'broadcaster-id' });
    expect(outside.posts).toEqual([
      {
        body: { message: 'Drop the link' },
        headers: {
          Authorization: 'Bearer twitch-account-access',
          'Client-Id': 'twitch-client-id',
          'Content-Type': 'application/json',
        },
        url: 'https://api.twitch.tv/helix/chat/messages?broadcaster_id=broadcaster-id&sender_id=sender-id',
      },
    ]);
  });

  it("posts to the account's own Twitch channel when the target names no channel or sender", async () => {
    const result = await deliver(
      { ...twitchTarget, channelId: '', senderId: undefined },
      'Fallback',
    );

    expect(result).toEqual({ resolvedTargetId: 'twitch-account-external' });
    expect(outside.posts).toMatchObject([
      {
        url: 'https://api.twitch.tv/helix/chat/messages?broadcaster_id=twitch-account-external&sender_id=twitch-account-external',
      },
    ]);
  });

  it('sends nothing to Twitch when there is no broadcaster to post to', async () => {
    account('twitch-account').externalId = null;

    await expect(
      deliver({ ...twitchTarget, channelId: '' }, 'Hello'),
    ).rejects.toThrow('Twitch target is missing broadcaster ID');
    expect(outside.posts).toEqual([]);
  });

  it.each<[string, Row]>([
    ['another organization', { organizationId: 'org-2' }],
    ['another brand of the organization', { brandId: 'brand-2' }],
    ['a disconnected account', { isConnected: false }],
    ['a deleted account', { isDeleted: true }],
  ])('posts from no account of %s', async (_name, columns) => {
    Object.assign(account('twitch-account'), columns);

    await expect(deliver(twitchTarget, 'Hello')).rejects.toThrow(
      'Credential twitch-account not found for livestream target',
    );
    expect(outside.posts).toEqual([]);
  });

  it('lets a bot without a brand post from any account of its organization', async () => {
    await deliver(twitchTarget, 'Hello', { ...bot, brandId: undefined });

    expect(outside.posts).toHaveLength(1);
  });

  it.each([
    ['youtube', 'TWITCH'],
    ['twitch', 'YOUTUBE'],
    ['twitch', 'INSTAGRAM'],
  ])('does not post to a %s chat from a %s account', async (chat, held) => {
    const target = chat === 'youtube' ? youtubeTarget : twitchTarget;
    account(String(target.credentialId)).platform = held;

    await expect(deliver(target, 'Hello')).rejects.toThrow('not found');
    expect(outside.posts).toEqual([]);
  });

  it('refuses a target without an account', async () => {
    await expect(
      deliver({ ...twitchTarget, credentialId: undefined }, 'Hello'),
    ).rejects.toThrow('No credential configured for twitch target');
  });

  it.each([youtubeTarget, twitchTarget])(
    'sends nothing to $platform when the account has no access token',
    async (target) => {
      account(String(target.credentialId)).accessToken = null;

      await expect(deliver(target, 'Hello')).rejects.toThrow(
        'Livestream credential is missing accessToken',
      );
      expect(outside.posts).toEqual([]);
    },
  );

  it('sends nothing to Twitch without a configured client ID', async () => {
    const { TWITCH_CLIENT_ID: _, ...values } = CONFIG;

    await expect(deliver(twitchTarget, 'Hello', bot, values)).rejects.toThrow(
      'TWITCH_CLIENT_ID is not configured',
    );
    expect(outside.posts).toEqual([]);
  });

  it.each(OUTSIDE_CALLERS)(
    'sends nothing to a YouTube live chat for %s',
    async (_name, caller) => {
      await expect(
        runWithActionOrigin(caller, () =>
          serviceWith().deliverMessage(bot, youtubeTarget, 'Ship it live'),
        ),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      expect(outside.posts).toEqual([]);
    },
  );

  it('posts to a YouTube live chat for an agent after the member pressed the card', async () => {
    await runWithActionOrigin(
      { isMemberConfirmedInThread: true, origin: ActionOrigin.AGENT },
      () => serviceWith().deliverMessage(bot, youtubeTarget, 'Ship it live'),
    );

    expect(outside.posts).toHaveLength(1);
  });

  it.each([
    ['a scheduled workflow', ActionOrigin.WORKFLOW],
    ['an agent on its own', ActionOrigin.AGENT],
    ['a job with no known caller', ActionOrigin.UNKNOWN],
  ])('sends nothing to a YouTube live chat for %s', async (_name, origin) => {
    await expect(
      runWithActionOrigin({ origin }, () =>
        serviceWith().deliverMessage(bot, youtubeTarget, 'Ship it live'),
      ),
    ).rejects.toBeInstanceOf(YoutubeMemberApprovalRequiredException);
    expect(outside.posts).toEqual([]);
  });
});
