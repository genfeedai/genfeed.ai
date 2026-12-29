import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import {
  type BotDocument,
  type BotTarget,
} from '@api/collections/bots/schemas/bot.schema';
import { BotsLivestreamDeliveryService } from '@api/collections/bots/services/bots-livestream-delivery.service';
import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import { YoutubeMemberApprovalRequiredException } from '@api/publish-approvals/youtube-member-approval';
import { ActionOrigin } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import axios from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  liveBroadcastsListMock,
  oauth2ConstructorMock,
  setCredentialsMock,
  youtubeFactoryMock,
} = vi.hoisted(() => {
  const setCredentialsMock = vi.fn();
  const liveBroadcastsListMock = vi.fn();
  const youtubeFactoryMock = vi.fn(() => ({
    liveBroadcasts: {
      list: liveBroadcastsListMock,
    },
  }));
  const oauth2ConstructorMock = vi.fn(function OAuth2Mock() {
    return {
      setCredentials: setCredentialsMock,
    };
  });

  return {
    liveBroadcastsListMock,
    oauth2ConstructorMock,
    setCredentialsMock,
    youtubeFactoryMock,
  };
});

vi.mock('axios', () => ({
  default: {
    post: vi.fn(),
  },
  post: vi.fn(),
}));

vi.mock('google-auth-library', () => ({
  OAuth2Client: oauth2ConstructorMock,
}));

vi.mock('@googleapis/youtube', () => ({
  youtube: youtubeFactoryMock,
}));

describe('BotsLivestreamDeliveryService', () => {
  const axiosPostMock = vi.mocked(axios.post);
  const configGet = vi.fn();
  const configService = asConfigService({ get: configGet });

  // Scalar FK only — the `organization` alias is undefined on an unpopulated
  // row, which is exactly the shape the delivery path receives.
  const bot = {
    organizationId: 'org-123',
  } as BotDocument;

  const youtubeTarget = {
    channelId: 'youtube-channel-id',
    credentialId: 'credential-id',
    liveChatId: 'configured-live-chat-id',
    platform: 'youtube',
  } as BotTarget;

  const credential = {
    accessToken: 'access-token',
    externalId: 'credential-external-id',
    refreshToken: 'refresh-token',
  } as CredentialDocument;

  let prismaService: { credential: { findFirst: ReturnType<typeof vi.fn> } };
  let service: BotsLivestreamDeliveryService;

  /** A message a member sent from the livestream page. */
  function deliverAsMember(
    ...args: Parameters<BotsLivestreamDeliveryService['deliverMessage']>
  ) {
    return runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
      service.deliverMessage(...args),
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();

    prismaService = {
      credential: { findFirst: vi.fn().mockResolvedValue(credential) },
    };

    configGet.mockImplementation((key: string) => {
      const values: Record<string, string> = {
        TWITCH_CLIENT_ID: 'twitch-client-id',
        GOOGLE_OAUTH_CLIENT_ID: 'google-oauth-client-id',
        GOOGLE_OAUTH_CLIENT_SECRET: 'google-oauth-client-secret',
        YOUTUBE_REDIRECT_URI: 'https://genfeed.ai/oauth/youtube/callback',
      };

      return values[key];
    });

    liveBroadcastsListMock.mockResolvedValue({
      data: {
        items: [
          {
            snippet: {
              liveChatId: 'resolved-live-chat-id',
            },
          },
        ],
      },
    });

    service = new BotsLivestreamDeliveryService(
      configService,
      prismaService as never,
    );
  });

  it('posts to a configured YouTube live chat target', async () => {
    const target = {
      channelId: 'youtube-channel-id',
      credentialId: 'credential-id',
      liveChatId: 'configured-live-chat-id',
      platform: 'youtube',
    } as BotTarget;

    const result = await deliverAsMember(bot, target, 'Ship it live');

    expect(prismaService.credential.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'credential-id',
        isConnected: true,
        isDeleted: false,
        organizationId: 'org-123',
        platform: 'YOUTUBE',
      },
    });
    expect(axiosPostMock).toHaveBeenCalledWith(
      'https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet',
      {
        snippet: {
          liveChatId: 'configured-live-chat-id',
          textMessageDetails: {
            messageText: 'Ship it live',
          },
          type: 'textMessageEvent',
        },
      },
      {
        headers: {
          Authorization: 'Bearer access-token',
        },
      },
    );
    expect(youtubeFactoryMock).not.toHaveBeenCalled();
    expect(result).toEqual({ resolvedTargetId: 'configured-live-chat-id' });
  });

  it('resolves the active YouTube live chat when the target does not provide one', async () => {
    const target = {
      channelId: 'youtube-channel-id',
      credentialId: 'credential-id',
      platform: 'youtube',
    } as BotTarget;

    const result = await deliverAsMember(bot, target, 'Ask the audience');

    expect(oauth2ConstructorMock).toHaveBeenCalledWith(
      'google-oauth-client-id',
      'google-oauth-client-secret',
      'https://genfeed.ai/oauth/youtube/callback',
    );
    expect(setCredentialsMock).toHaveBeenCalledWith({
      access_token: 'access-token',
      refresh_token: 'refresh-token',
    });
    expect(youtubeFactoryMock).toHaveBeenCalledWith({
      auth: expect.any(Object),
      version: 'v3',
    });
    expect(liveBroadcastsListMock).toHaveBeenCalledWith({
      broadcastStatus: 'active',
      mine: true,
      part: ['snippet', 'status'],
    });
    expect(axiosPostMock).toHaveBeenLastCalledWith(
      'https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet',
      expect.objectContaining({
        snippet: expect.objectContaining({
          liveChatId: 'resolved-live-chat-id',
        }),
      }),
      expect.any(Object),
    );
    expect(result).toEqual({ resolvedTargetId: 'resolved-live-chat-id' });
  });

  it('throws when no active YouTube live chat can be resolved', async () => {
    liveBroadcastsListMock.mockResolvedValue({
      data: {
        items: [],
      },
    });

    const target = {
      channelId: 'youtube-channel-id',
      credentialId: 'credential-id',
      platform: 'youtube',
    } as BotTarget;

    await expect(
      deliverAsMember(bot, target, 'No chat target'),
    ).rejects.toThrow('No active YouTube live chat could be resolved');

    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('posts to Twitch chat with the expected Helix query params and headers', async () => {
    const target = {
      channelId: 'broadcaster-id',
      credentialId: 'credential-id',
      platform: 'twitch',
      senderId: 'sender-id',
    } as BotTarget;

    const result = await deliverAsMember(bot, target, 'Drop the link');

    expect(axiosPostMock).toHaveBeenCalledWith(
      'https://api.twitch.tv/helix/chat/messages?broadcaster_id=broadcaster-id&sender_id=sender-id',
      {
        message: 'Drop the link',
      },
      {
        headers: {
          Authorization: 'Bearer access-token',
          'Client-Id': 'twitch-client-id',
          'Content-Type': 'application/json',
        },
      },
    );
    expect(result).toEqual({ resolvedTargetId: 'broadcaster-id' });
  });

  it('falls back to the credential external ID for Twitch sender and broadcaster IDs', async () => {
    const target = {
      channelId: '',
      credentialId: 'credential-id',
      platform: 'twitch',
    } as BotTarget;

    const result = await deliverAsMember(bot, target, 'Fallback IDs');

    expect(axiosPostMock).toHaveBeenCalledWith(
      'https://api.twitch.tv/helix/chat/messages?broadcaster_id=credential-external-id&sender_id=credential-external-id',
      {
        message: 'Fallback IDs',
      },
      expect.any(Object),
    );
    expect(result).toEqual({ resolvedTargetId: 'credential-external-id' });
  });

  it("delivers a brand's bot only from that brand's account", async () => {
    const accounts = [{ ...credential, brandId: 'brand-2', id: 'sibling' }];
    prismaService.credential.findFirst.mockImplementation(
      async ({ where }: { where: { brandId?: string; id: string } }) =>
        accounts.find(
          (account) =>
            account.id === where.id &&
            (where.brandId === undefined || account.brandId === where.brandId),
        ) ?? null,
    );
    const target = { credentialId: 'sibling', platform: 'twitch' } as BotTarget;

    await expect(
      deliverAsMember(
        { ...bot, brandId: 'brand-1' } as BotDocument,
        target,
        'Hello',
      ),
    ).rejects.toThrow('Credential sibling not found for livestream target');
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it.each([
    ['youtube', 'TWITCH'],
    ['twitch', 'YOUTUBE'],
    ['twitch', 'INSTAGRAM'],
  ])(
    'does not post to a %s target from a %s account',
    async (platform, held) => {
      const account = { ...credential, platform: held };
      prismaService.credential.findFirst.mockImplementation(
        async ({ where }: { where: { platform?: string } }) =>
          where.platform === undefined || where.platform === account.platform
            ? account
            : null,
      );
      const target = {
        channelId: 'channel-id',
        credentialId: 'credential-id',
        liveChatId: 'live-chat-id',
        platform,
      } as BotTarget;

      await expect(deliverAsMember(bot, target, 'Hello')).rejects.toThrow(
        'Credential credential-id not found',
      );
      expect(axiosPostMock).not.toHaveBeenCalled();
    },
  );

  it('throws when the target credential is missing', async () => {
    prismaService.credential.findFirst.mockResolvedValue(null);

    const target = {
      channelId: 'youtube-channel-id',
      credentialId: 'missing-credential-id',
      platform: 'youtube',
    } as BotTarget;

    await expect(
      deliverAsMember(bot, target, 'Missing credential'),
    ).rejects.toThrow(
      'Credential missing-credential-id not found for livestream target',
    );
  });

  it('throws when Twitch client ID is not configured', async () => {
    configGet.mockImplementation((key: string) => {
      if (key === 'TWITCH_CLIENT_ID') {
        return undefined;
      }

      return 'configured';
    });

    const target = {
      channelId: 'broadcaster-id',
      credentialId: 'credential-id',
      platform: 'twitch',
    } as BotTarget;

    await expect(deliverAsMember(bot, target, 'No client ID')).rejects.toThrow(
      'TWITCH_CLIENT_ID is not configured',
    );
  });

  it.each(OUTSIDE_CALLERS)(
    'sends nothing to a YouTube live chat for %s',
    async (_name, caller) => {
      const target = {
        channelId: 'youtube-channel-id',
        credentialId: 'credential-id',
        liveChatId: 'configured-live-chat-id',
        platform: 'youtube',
      } as BotTarget;
      await expect(
        runWithActionOrigin(caller, () =>
          service.deliverMessage(bot, target, 'Ship it live'),
        ),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      expect(axiosPostMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a member in the app', { origin: ActionOrigin.UI }],
    [
      'an agent after the member pressed the card in the thread',
      { isMemberConfirmedInThread: true, origin: ActionOrigin.AGENT },
    ],
  ])('posts to a YouTube live chat for %s', async (_name, caller) => {
    await runWithActionOrigin(caller, () =>
      service.deliverMessage(bot, youtubeTarget, 'Ship it live'),
    );
    expect(axiosPostMock).toHaveBeenCalledOnce();
  });

  it.each([
    ['a scheduled workflow', ActionOrigin.WORKFLOW],
    ['an agent on its own', ActionOrigin.AGENT],
    ['a job with no known caller', ActionOrigin.UNKNOWN],
  ])('sends nothing to a YouTube live chat for %s', async (_name, origin) => {
    await expect(
      runWithActionOrigin({ origin }, () =>
        service.deliverMessage(bot, youtubeTarget, 'Ship it live'),
      ),
    ).rejects.toBeInstanceOf(YoutubeMemberApprovalRequiredException);
    expect(axiosPostMock).not.toHaveBeenCalled();
  });
});
