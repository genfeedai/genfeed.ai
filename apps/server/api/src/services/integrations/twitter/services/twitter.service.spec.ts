import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ProviderCreditReporter } from '@api/services/integrations/_shared/provider-credit-reporter';

const mockSendDm = vi.fn();

vi.mock('twitter-api-v2', () => {
  const MockTwitterApi = vi.fn(function TwitterApiMock() {
    return {
      v2: { sendDm: mockSendDm, sendDmInConversation: mockSendDm },
    };
  });
  return { TwitterApi: MockTwitterApi };
});

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((val: string) => val) },
}));

import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import { SERVER_TOKENS } from '@api/server.dependencies';
import {
  resolveTwitterReplySettings,
  TwitterService,
} from '@api/services/integrations/twitter/services/twitter.service';
import { TwitterResponseMapper } from '@api/services/integrations/twitter/services/twitter-response.mapper';
import { CredentialPlatform } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { TwitterApi } from 'twitter-api-v2';

function makeTwitterCredential(
  overrides: Partial<CredentialDocument> = {},
): CredentialDocument {
  return {
    accessToken: 'access-token',
    id: 'cred-id',
    isConnected: true,
    isDeleted: false,
    refreshToken: 'refresh-token',
    userId: 'user-id',
    ...overrides,
  } as CredentialDocument;
}

describe('TwitterService', () => {
  let service: TwitterService;
  const outage = new Set<string>();
  const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
  let credentialsResolveMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    const credentialsMock = {
      findBrandAccounts: vi.fn(async () => {
        const credential = await credentialsMock.findOne();
        return credential ? [credential] : [];
      }),
      findOne: vi.fn().mockResolvedValue(null),
      // Multi-account resolution routes through `resolveBrandAccount`; the double
      // answers with whatever `findOne` is primed to return so the existing
      // single-account cases keep describing one connected account.
      resolveBrandAccount: vi.fn((options: { credentialId?: string | null }) =>
        credentialsMock.findOne(options),
      ),
    };
    credentialsResolveMock = credentialsMock.resolveBrandAccount;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TwitterService,
        {
          provide: ProviderCreditReporter,
          useValue: {
            refused: (provider: string) => outage.add(provider),
            recovered: (provider: string) => outage.delete(provider),
          },
        },
        TwitterResponseMapper,
        { provide: ActivityRecorderService, useValue: {} },
        { provide: ConfigService, useValue: { get: vi.fn() } },
        {
          provide: SERVER_TOKENS.credentials,
          useValue: credentialsMock,
        },
        { provide: HttpService, useValue: { get: vi.fn(), post: vi.fn() } },
        {
          provide: LoggerService,
          useValue: logger,
        },
      ],
    }).compile();

    service = module.get<TwitterService>(TwitterService);
  });

  it('marks X credit depletion and clears it on a successful app request', async () => {
    const get = vi
      .fn()
      .mockRejectedValueOnce({ code: 402, data: { title: 'CreditsDepleted' } })
      .mockResolvedValueOnce({
        data: { id: '1', username: 'test', name: 'Test' },
      });
    service.twitterClient = { v2: { get } } as unknown as TwitterApi;
    await expect(service.getUserByUsername('test')).rejects.toMatchObject({
      statusCode: 402,
    });
    expect(outage.has('twitter')).toBe(true);
    await service.getUserByUsername('test');
    expect(outage.has('twitter')).toBe(false);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('resolves an explicit X credential within the requested brand', async () => {
    await expect(
      service.refreshToken('org-1', 'brand-1', 'credential-1'),
    ).rejects.toThrow('Twitter credential not found');

    expect(credentialsResolveMock).toHaveBeenCalledWith({
      brandId: 'brand-1',
      credentialId: 'credential-1',
      isDisconnectedIncluded: true,
      organizationId: 'org-1',
      platform: CredentialPlatform.TWITTER,
    });
  });

  describe('resolveTwitterReplySettings', () => {
    it('maps the following policy to Twitter vocabulary', () => {
      expect(resolveTwitterReplySettings({ replyPolicy: 'following' })).toBe(
        'following',
      );
    });

    it('maps the mentioned policy to Twitter vocabulary', () => {
      expect(resolveTwitterReplySettings({ replyPolicy: 'mentioned' })).toBe(
        'mentionedUsers',
      );
    });

    it('omits the field for the everyone policy', () => {
      // Twitter expresses "everyone" by leaving `reply_settings` off; sending
      // the literal value rejects the whole tweet.
      expect(
        resolveTwitterReplySettings({ replyPolicy: 'everyone' }),
      ).toBeUndefined();
    });

    it('omits the field when no policy was chosen', () => {
      expect(resolveTwitterReplySettings({})).toBeUndefined();
    });
  });

  describe('getMediaAnalytics', () => {
    it('fetches metrics', async () => {
      const getMock = vi.fn().mockResolvedValue({
        data: [
          {
            public_metrics: {
              bookmark_count: 0,
              like_count: 2,
              quote_count: 0,
              reply_count: 1,
              retweet_count: 0,
              view_count: 7,
            },
          },
        ],
      });

      service.twitterClient = {
        v2: { get: getMock },
      } as unknown as TwitterApi;

      const res = await service.getMediaAnalytics('id');

      expect(getMock).toHaveBeenCalledWith('tweets', expect.any(Object));
      expect(res).toEqual(
        expect.objectContaining({ comments: 1, likes: 2, views: 7 }),
      );
    });
  });

  describe('getTweetReplies', () => {
    const failWith = (code: number) => {
      service.twitterClient = {
        v2: {
          get: vi.fn().mockRejectedValue(
            Object.assign(new Error(`Request failed with code ${code}`), {
              code,
            }),
          ),
        },
      } as unknown as TwitterApi;
    };

    it('reports a 402 as the X account balance failure operators are alerted on', async () => {
      failWith(402);

      await expect(service.getTweetReplies('tweet-1')).rejects.toMatchObject({
        providerBalance: {
          failure: 'insufficient-credit',
          provider: 'twitter',
        },
        reason: 'spend_cap_reached',
        statusCode: 402,
      });
    });

    it('leaves a rate limit as X sent it', async () => {
      failWith(429);

      const error: unknown = await service
        .getTweetReplies('tweet-1')
        .catch((reason: unknown) => reason);

      expect(error).toMatchObject({ code: 429 });
      expect(error).not.toHaveProperty('providerBalance');
    });

    it('names the refused account token without reporting an error the app token can still fix', async () => {
      const refused = Object.assign(new Error('Request failed with code 401'), {
        code: 401,
      });
      vi.mocked(TwitterApi).mockImplementationOnce(function AccountClient() {
        return {
          v2: { get: vi.fn().mockRejectedValue(refused) },
        } as unknown as TwitterApi;
      });

      await expect(
        service.getTweetReplies('tweet-1', { accessToken: 'account-secret' }),
      ).rejects.toBe(refused);

      const lines = logger.warn.mock.calls;
      expect(lines.map(([, context]) => context)).toEqual([
        {
          error: 'Request failed with code 401',
          source: 'brand-oauth',
          statusCode: 401,
          tweetId: 'tweet-1',
        },
      ]);
      expect(JSON.stringify(lines)).not.toContain('account-secret');
      expect(logger.error.mock.calls).toEqual([]);
    });

    it('names the app token when X refuses that one', async () => {
      failWith(401);

      await expect(service.getTweetReplies('tweet-1')).rejects.toMatchObject({
        code: 401,
      });

      expect(logger.warn.mock.calls.map(([, context]) => context)).toEqual([
        expect.objectContaining({ source: 'app-bearer', statusCode: 401 }),
      ]);
    });
  });

  describe('getTrends', () => {
    it('records a swallowed credit refusal and only recovers on an actual X response', async () => {
      outage.clear();
      const get = vi
        .fn()
        .mockRejectedValueOnce({
          code: 402,
          data: { title: 'CreditsDepleted' },
        })
        .mockRejectedValueOnce(new Error('timeout'))
        .mockResolvedValueOnce({ data: [] });
      service.twitterClient = { v2: { get } } as unknown as TwitterApi;
      expect(await service.getTrends()).toEqual([]);
      expect(outage.has('twitter')).toBe(true);
      await service.getTrends();
      await service.getMediaAnalyticsBatch([]);
      expect(outage.has('twitter')).toBe(true);
      await service.getTrends();
      expect(outage.has('twitter')).toBe(false);
    });
    it('fetches trending topics', async () => {
      vi.spyOn(service, 'refreshToken').mockResolvedValue(
        makeTwitterCredential(),
      );

      const trendsMock = vi.fn().mockResolvedValue({
        data: [{ trend_name: '#test', tweet_count: 1200 }],
      });

      service.twitterClient = {
        v2: { get: trendsMock },
      } as unknown as TwitterApi;

      const res = await service.getTrends('o', 'a');

      expect(trendsMock).toHaveBeenCalledWith(
        'trends/by/woeid/23424977',
        expect.objectContaining({ max_trends: 10 }),
      );
      expect(res).toEqual([
        expect.objectContaining({
          mentions: 1200,
          topic: '#test',
          url: 'https://x.com/search?q=%23test',
        }),
      ]);
    });

    it('uses an explicit woeid when provided', async () => {
      vi.spyOn(service, 'refreshToken').mockResolvedValue(
        makeTwitterCredential(),
      );
      const trendsMock = vi.fn().mockResolvedValue({ data: [] });
      service.twitterClient = {
        v2: { get: trendsMock },
      } as unknown as TwitterApi;

      await service.getTrends('o', 'a', 44418);

      expect(trendsMock).toHaveBeenCalledWith(
        'trends/by/woeid/44418',
        expect.objectContaining({ max_trends: 10 }),
      );
    });
  });

  describe('sendCommentReplyDm', () => {
    it('sends a direct message to commenter', async () => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        makeTwitterCredential({
          accessToken: 'a',
          refreshToken: 'r',
        }),
      );

      mockSendDm.mockResolvedValue({});

      await service.sendCommentReplyDm('org', 'acc', 'user', 'hello');

      expect(mockSendDm).toHaveBeenCalledWith('user', {
        text: 'hello',
      });
    });
  });
});
