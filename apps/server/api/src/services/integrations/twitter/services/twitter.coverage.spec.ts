import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
/**
 * Additive coverage spec for TwitterService.
 * Covers methods and branches NOT exercised by twitter.service.spec.ts.
 *
 * Existing spec covers:
 *   - service instantiation
 *   - getMediaAnalytics (success path, public bearer client)
 *   - getTrends (success path)
 *   - sendCommentReplyDm (success path)
 *
 * This file covers:
 *   - buildTweetUrl
 *   - refreshToken (success w/ refreshToken, success w/o refreshToken → disconnect,
 *                   credential-not-found, catch-block error path)
 *   - searchRecentTweets (success, empty data, error)
 *   - getUserByUsername (success, null user, error)
 *   - getFollowers (success, error)
 *   - getTweetLikingUsers (success, error)
 *   - getTweetRetweetedBy (success, error)
 *   - getTrends (access-level 403 error, access-level 453 error, generic error)
 *   - sendCommentReplyDm (error propagation)
 *   - uploadMedia (single image success, multi-image success, >20 images error, error propagation)
 *   - postTweet (success, with reply, error propagation)
 *   - getMediaAnalytics (OAuth2 user-client path, video media type, rate-limit 429 path,
 *                        rate-limit with rateLimit property, non-rate-limit error)
 *   - getMediaAnalyticsBatch (empty ids, >100 ids, success with media, rate-limit, error)
 *   - getTweetById (bearer success, incomplete response, error)
 *   - repostTweet (success, error)
 */

import { of } from 'rxjs';
import { TwitterApi } from 'twitter-api-v2';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

// Module-level mocks

const {
  mockRefreshOAuth2Token,
  mockV2Get,
  mockV2Me,
  mockV2Retweet,
  mockV2Search,
  mockV2SendDmInConversation,
  mockV2SingleTweet,
  mockV2Tweet,
  mockV2UploadMedia,
} = vi.hoisted(() => ({
  mockRefreshOAuth2Token: vi.fn(),
  mockV2Get: vi.fn(),
  mockV2Me: vi.fn(),
  mockV2Retweet: vi.fn(),
  mockV2Search: vi.fn(),
  mockV2SendDmInConversation: vi.fn(),
  mockV2SingleTweet: vi.fn(),
  mockV2Tweet: vi.fn(),
  mockV2UploadMedia: vi.fn(),
}));

vi.mock('twitter-api-v2', () => {
  const MockTwitterApi = vi.fn(function TwitterApiMock() {
    return {
      refreshOAuth2Token: mockRefreshOAuth2Token,
      v2: {
        get: mockV2Get,
        me: mockV2Me,
        retweet: mockV2Retweet,
        search: mockV2Search,
        sendDmInConversation: mockV2SendDmInConversation,
        singleTweet: mockV2SingleTweet,
        tweet: mockV2Tweet,
        uploadMedia: mockV2UploadMedia,
      },
    };
  });
  return { TwitterApi: MockTwitterApi };
});

vi.mock('@libs/security/destination-guard', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@libs/security/destination-guard')>();
  return { ...actual, safeFetch: vi.fn() };
});

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((val: string) => `decrypted:${val}`) },
}));

vi.mock('@genfeedai/helpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/helpers')>();

  return {
    ...actual,
    SocialUrlHelper: {
      buildTwitterUrl: vi.fn(
        (tweetId: string, username: string) =>
          `https://x.com/${username}/status/${tweetId}`,
      ),
    },
  };
});

vi.mock('@api/shared/utils/html-to-text/html-to-text.util', () => ({
  htmlToText: vi.fn((val: string) => val),
}));

// Imports

import { SERVER_TOKENS } from '@api/server.dependencies';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { TwitterResponseMapper } from '@api/services/integrations/twitter/services/twitter-response.mapper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { safeFetch } from '@libs/security/destination-guard';
import { HttpService } from '@nestjs/axios';
import { Test, type TestingModule } from '@nestjs/testing';

// Helpers

/** Minimal credential document shape used across multiple tests. */
const makeCredential = (overrides: Record<string, unknown> = {}) => ({
  accessToken: 'enc-access-token',
  id: 'cred-id',
  isConnected: true,
  isDeleted: false,
  refreshToken: 'enc-refresh-token',
  updatedAt: new Date('2026-11-29T00:00:00.000Z'),
  userId: 'user-id',
  ...overrides,
});

// Suite

describe('TwitterService (coverage)', () => {
  let service: TwitterService;
  let credentialsService: {
    findBrandAccounts: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
    patchIfUnchanged: ReturnType<typeof vi.fn>;
    resolveBrandAccount: ReturnType<typeof vi.fn>;
  };
  let activitiesService: { record: ReturnType<typeof vi.fn> };
  let loggerService: {
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
  let httpService: { get: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(safeFetch).mockReset();

    credentialsService = {
      findBrandAccounts: vi.fn(async () => {
        const credential = await (credentialsService.findOne as Mock)();
        return credential ? [credential] : [];
      }),
      findOne: vi.fn().mockResolvedValue(null),
      patch: vi.fn().mockResolvedValue(makeCredential()),
      patchIfUnchanged: vi.fn().mockResolvedValue(true),
      // Multi-account resolution routes through `resolveBrandAccount`; the double
      // answers with whatever `findOne` is primed to return so the existing
      // single-account cases keep describing one connected account.
      resolveBrandAccount: vi.fn((options: { credentialId?: string | null }) =>
        (credentialsService.findOne as Mock)(options),
      ),
    };

    activitiesService = {
      record: vi.fn().mockResolvedValue({}),
    };

    loggerService = {
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    httpService = {
      get: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TwitterService,
        TwitterResponseMapper,
        { provide: ActivityRecorderService, useValue: activitiesService },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn(() => 'cfg-val'),
            ingredientsEndpoint: 'http://media.internal:9000/ingredients',
          },
        },
        { provide: SERVER_TOKENS.credentials, useValue: credentialsService },
        { provide: HttpService, useValue: httpService },
        { provide: LoggerService, useValue: loggerService },
      ],
    }).compile();

    service = module.get<TwitterService>(TwitterService);
  });

  // buildTweetUrl

  describe('buildTweetUrl', () => {
    it('returns canonical Twitter URL from SocialUrlHelper', () => {
      const result = service.buildTweetUrl('123', 'testuser');
      expect(result).toBe('https://x.com/testuser/status/123');
    });
  });

  // refreshToken

  describe('refreshToken', () => {
    it('throws when credential not found', async () => {
      credentialsService.findOne.mockResolvedValue(null);

      await expect(service.refreshToken('org', 'brand')).rejects.toThrow(
        'Twitter credential not found',
      );
    });

    it('refreshes OAuth2 token and patches credential', async () => {
      const cred = makeCredential({ refreshToken: 'enc-rt' });
      credentialsService.findOne.mockResolvedValue(cred);
      mockRefreshOAuth2Token.mockResolvedValue({
        accessToken: 'new-access',
        expiresIn: 7200,
        refreshToken: 'new-refresh',
        scope: 'tweet.read users.read',
      });
      const updated = makeCredential({ accessToken: 'new-access' });
      credentialsService.patch.mockResolvedValue(updated);

      const result = await service.refreshToken('org', 'brand');

      expect(mockRefreshOAuth2Token).toHaveBeenCalledWith('decrypted:enc-rt');
      expect(credentialsService.patch).toHaveBeenCalledWith(
        cred.id,
        expect.objectContaining({
          accessToken: 'new-access',
          isConnected: true,
          grantedScopes: ['tweet.read', 'users.read'],
          grantedScopesCapturedAt: expect.any(Date),
        }),
      );
      expect(result).toEqual(updated);
    });

    it('never writes isDeleted, so a credential deleted mid-refresh stays deleted', async () => {
      credentialsService.findOne.mockResolvedValue(
        makeCredential({ refreshToken: 'enc-rt' }),
      );
      mockRefreshOAuth2Token.mockResolvedValue({
        accessToken: 'new-access',
        expiresIn: 7200,
        refreshToken: 'new-refresh',
      });
      credentialsService.patch.mockResolvedValue(makeCredential());

      await service.refreshToken('org', 'brand');

      expect(credentialsService.patch.mock.calls[0][1]).not.toHaveProperty(
        'isDeleted',
      );
    });

    it('propagates a failed write without sending another refresh request', async () => {
      const cred = makeCredential({ refreshToken: 'enc-rt' });
      credentialsService.findOne.mockResolvedValue(cred);
      mockRefreshOAuth2Token.mockResolvedValue({
        accessToken: 'new-access',
        expiresIn: 7200,
        refreshToken: 'new-refresh',
      });
      const error = Object.assign(
        new Error('Unable to start a transaction in the given time.'),
        { code: 'P2028' },
      );
      credentialsService.patch.mockRejectedValue(error);

      await expect(service.refreshToken('org', 'brand')).rejects.toBe(error);

      expect(mockRefreshOAuth2Token).toHaveBeenCalledTimes(1);
      expect(credentialsService.patch).toHaveBeenCalledExactlyOnceWith(
        cred.id,
        expect.objectContaining({
          accessToken: 'new-access',
          refreshToken: 'new-refresh',
        }),
      );
      expect(activitiesService.record).not.toHaveBeenCalled();
    });

    it('disconnects and throws when credential has no refreshToken (OAuth 1.0a)', async () => {
      const cred = makeCredential({ refreshToken: null });
      credentialsService.findOne.mockResolvedValue(cred);

      await expect(service.refreshToken('org', 'brand')).rejects.toThrow(
        'Twitter credential requires reconnection',
      );

      expect(credentialsService.patchIfUnchanged).toHaveBeenCalledWith(
        cred.id,
        'org',
        cred.updatedAt,
        { isConnected: false },
      );
    });

    it('looks up a specific credential when refreshToken receives a credential id', async () => {
      credentialsService.findOne.mockResolvedValue(
        makeCredential({ refreshToken: 'enc-rt' }),
      );
      mockRefreshOAuth2Token.mockResolvedValue({
        accessToken: 'new-access',
        expiresIn: 7200,
        refreshToken: 'new-refresh',
        scope: 'tweet.read users.read',
      });

      await service.refreshToken('org', 'brand', 'cred-id');

      expect(credentialsService.resolveBrandAccount).toHaveBeenCalledWith({
        brandId: 'brand',
        credentialId: 'cred-id',
        isDisconnectedIncluded: true,
        organizationId: 'org',
        platform: 'twitter',
      });
    });
  });

  describe('getValidCredential', () => {
    it('returns the stored credential when the access token is still valid', async () => {
      const cred = makeCredential({
        accessTokenExpiry: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
      credentialsService.findOne.mockResolvedValue(cred);

      const result = await service.getValidCredential(
        'org',
        'brand',
        'cred-id',
      );

      expect(result).toEqual(cred);
      expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
    });

    it('refreshes an expired credential instead of using the stale token', async () => {
      const cred = makeCredential({
        accessTokenExpiry: new Date('2020-01-01T00:00:00.000Z'),
        refreshToken: 'enc-rt',
      });
      credentialsService.findOne.mockResolvedValue(cred);
      mockRefreshOAuth2Token.mockResolvedValue({
        accessToken: 'new-access',
        expiresIn: 7200,
        refreshToken: 'new-refresh',
        scope: 'tweet.read',
      });
      const updated = makeCredential({ accessToken: 'new-access' });
      credentialsService.patch.mockResolvedValue(updated);

      const result = await service.getValidCredential(
        'org',
        'brand',
        'cred-id',
      );

      expect(mockRefreshOAuth2Token).toHaveBeenCalled();
      expect(result).toEqual(updated);
    });
  });

  describe('handleAuthorizationError', () => {
    it('disconnects only on authorization failures', async () => {
      await expect(
        service.handleAuthorizationError(
          'cred-id',
          { response: { status: 401 } },
          'refresh',
        ),
      ).resolves.toBe(true);
      expect(credentialsService.patch).toHaveBeenCalledWith('cred-id', {
        isConnected: false,
      });

      credentialsService.patch.mockClear();
      await expect(
        service.handleAuthorizationError(
          'cred-id',
          { response: { data: { title: 'client-not-enrolled' }, status: 403 } },
          'refresh',
        ),
      ).resolves.toBe(false);
      expect(credentialsService.patch).not.toHaveBeenCalled();
    });
  });

  describe('refreshToken errors', () => {
    it('reports an unrelated HTTP 400 safely and keeps the credential connected', async () => {
      credentialsService.findOne.mockResolvedValue(
        makeCredential({ refreshToken: 'enc-rt' }),
      );
      mockRefreshOAuth2Token.mockRejectedValue(
        Object.assign(new Error('Sensitive provider error'), {
          code: 400,
          data: {
            error: 'invalid_request',
            error_description: 'Invalid parameter',
          },
        }),
      );

      await expect(service.refreshToken('org', 'brand')).rejects.toThrow(
        'X rejected the token refresh request (HTTP 400)',
      );
      expect(credentialsService.patch).not.toHaveBeenCalled();
      expect(activitiesService.record).not.toHaveBeenCalled();
    });

    it.each([
      {
        name: 'invalid_grant',
        error: Object.assign(new Error('Request failed with code 400'), {
          code: 400,
          data: { error: 'invalid_grant', error_description: 'Token revoked' },
        }),
      },
      {
        name: 'invalid_request for an invalid token',
        error: Object.assign(new Error('Request failed with code 400'), {
          code: 400,
          data: {
            error: 'invalid_request',
            error_description: 'Value passed for the token was invalid.',
          },
        }),
      },
      {
        name: '401',
        error: Object.assign(new Error('Request failed with code 401'), {
          code: 401,
        }),
      },
    ])(
      'marks disconnected, logs activity, and rethrows on $name',
      async ({ error }) => {
        const cred = makeCredential({ refreshToken: 'enc-rt' });
        credentialsService.findOne.mockResolvedValue(cred);
        mockRefreshOAuth2Token.mockRejectedValue(error);

        await expect(service.refreshToken('org', 'brand')).rejects.toThrow(
          'X refused the refresh token. Please reconnect your X account.',
        );

        expect(credentialsService.patchIfUnchanged).toHaveBeenCalledWith(
          cred.id,
          'org',
          cred.updatedAt,
          { isConnected: false },
        );
        expect(activitiesService.record).toHaveBeenCalledOnce();
      },
    );

    it.each([
      {
        name: 'a network error',
        error: Object.assign(new Error('socket hang up'), {
          code: 'ECONNRESET',
        }),
      },
      {
        name: 'a 503',
        error: Object.assign(new Error('Request failed with code 503'), {
          code: 503,
        }),
      },
      {
        name: 'a misconfigured client (invalid_client)',
        error: Object.assign(new Error('Request failed with code 401'), {
          code: 401,
          data: { error: 'invalid_client' },
        }),
      },
    ])(
      'keeps the credential connected and rethrows on $name',
      async ({ error }) => {
        const cred = makeCredential({ refreshToken: 'enc-rt' });
        credentialsService.findOne.mockResolvedValue(cred);
        mockRefreshOAuth2Token.mockRejectedValue(error);

        await expect(service.refreshToken('org', 'brand')).rejects.toBe(error);

        expect(credentialsService.patch).not.toHaveBeenCalled();
        expect(activitiesService.record).not.toHaveBeenCalled();
      },
    );

    describe('when another refresh of the same credential won', () => {
      const rejectedGrant = () =>
        Object.assign(new Error('Request failed with code 400'), {
          code: 400,
          data: { error: 'invalid_grant' },
        });

      it('returns the credential the winning refresh stored and stays connected', async () => {
        const loaded = makeCredential({ refreshToken: 'enc-rt-0' });
        const storedByWinner = makeCredential({
          accessToken: 'winner-access',
          accessTokenExpiry: new Date(Date.now() + 2 * 60 * 60 * 1000),
          refreshToken: 'enc-rt-1',
        });
        credentialsService.findOne
          .mockResolvedValueOnce(loaded)
          .mockResolvedValue(storedByWinner);
        mockRefreshOAuth2Token.mockRejectedValue(rejectedGrant());

        const result = await service.refreshToken('org', 'brand', 'cred-id');

        expect(result).toBe(storedByWinner);
        expect(credentialsService.patch).not.toHaveBeenCalled();
        expect(activitiesService.record).not.toHaveBeenCalled();
      });

      it('tells the owner by email which account was disconnected and keeps the reason on the activity', async () => {
        const loaded = makeCredential({
          externalHandle: '@vincentshipsit',
          platform: 'TWITTER',
          refreshToken: 'enc-rt-0',
        });
        credentialsService.findOne.mockResolvedValue(loaded);
        mockRefreshOAuth2Token.mockRejectedValue(rejectedGrant());

        await expect(
          service.refreshToken('org', 'brand', 'cred-id'),
        ).rejects.toThrow();

        expect(activitiesService.record).toHaveBeenCalledWith(
          expect.objectContaining({
            alert: {
              payload: {
                credentialId: loaded.id,
                event: 'channel_disconnected',
                kind: 'alert_email',
                label: '@vincentshipsit',
                summary:
                  'X ended the connection to Genfeed. Posts scheduled on this account will fail until you reconnect it.',
                version: 1,
              },
            },
            userId: 'user-id',
            value: 'X disconnected: The OAuth refresh token is no longer valid',
          }),
        );
      });

      it('disconnects when the stored credential has not changed', async () => {
        const loaded = makeCredential({ refreshToken: 'enc-rt-0' });
        credentialsService.findOne.mockResolvedValue(loaded);
        const error = rejectedGrant();
        mockRefreshOAuth2Token.mockRejectedValue(error);

        await expect(
          service.refreshToken('org', 'brand', 'cred-id'),
        ).rejects.toThrow('Please reconnect your X account.');

        expect(credentialsService.patchIfUnchanged).toHaveBeenCalledWith(
          'cred-id',
          'org',
          loaded.updatedAt,
          { isConnected: false },
        );
        expect(activitiesService.record).toHaveBeenCalledOnce();
      });

      it('leaves the channel connected when a peer wrote the credential after it was read', async () => {
        const loaded = makeCredential({ refreshToken: 'enc-rt-0' });
        const storedByWinner = makeCredential({
          accessToken: 'winner-access',
          accessTokenExpiry: new Date(Date.now() + 2 * 60 * 60 * 1000),
          refreshToken: 'enc-rt-1',
          updatedAt: new Date('2026-11-29T00:00:01.000Z'),
        });
        // Read twice before the peer's write is visible, then it is.
        credentialsService.findOne
          .mockResolvedValueOnce(loaded)
          .mockResolvedValueOnce(loaded)
          .mockResolvedValueOnce(loaded)
          .mockResolvedValue(storedByWinner);
        credentialsService.patchIfUnchanged.mockResolvedValue(false);
        mockRefreshOAuth2Token.mockRejectedValue(rejectedGrant());

        const result = await service.refreshToken('org', 'brand', 'cred-id');

        expect(result).toBe(storedByWinner);
        expect(activitiesService.record).not.toHaveBeenCalled();
      });

      it('does not record a second disconnect when a peer already disconnected it', async () => {
        const loaded = makeCredential({ refreshToken: 'enc-rt-0' });
        credentialsService.findOne
          .mockResolvedValueOnce(loaded)
          .mockResolvedValue({ ...loaded, isConnected: false });
        const error = rejectedGrant();
        mockRefreshOAuth2Token.mockRejectedValue(error);

        await expect(
          service.refreshToken('org', 'brand', 'cred-id'),
        ).rejects.toThrow('Please reconnect your X account.');

        expect(credentialsService.patch).not.toHaveBeenCalled();
        expect(activitiesService.record).not.toHaveBeenCalled();
      });

      it('shares one provider call between concurrent refreshes in this process', async () => {
        credentialsService.findOne.mockResolvedValue(
          makeCredential({ refreshToken: 'enc-rt-0' }),
        );
        mockRefreshOAuth2Token.mockResolvedValueOnce({
          accessToken: 'new-access',
          expiresIn: 7200,
          refreshToken: 'enc-rt-1',
        });
        mockRefreshOAuth2Token.mockRejectedValue(rejectedGrant());
        const refreshed = makeCredential({ accessToken: 'new-access' });
        credentialsService.patch.mockResolvedValue(refreshed);

        const results = await Promise.all([
          service.refreshToken('org', 'brand', 'cred-id'),
          service.refreshToken('org', 'brand', 'cred-id'),
        ]);

        expect(results).toEqual([refreshed, refreshed]);
        expect(mockRefreshOAuth2Token).toHaveBeenCalledOnce();
        expect(activitiesService.record).not.toHaveBeenCalled();
      });

      it('records one disconnect when concurrent refreshes are both rejected', async () => {
        credentialsService.findOne.mockResolvedValue(
          makeCredential({ refreshToken: 'enc-rt-0' }),
        );
        mockRefreshOAuth2Token.mockRejectedValue(rejectedGrant());

        const outcomes = await Promise.allSettled([
          service.refreshToken('org', 'brand', 'cred-id'),
          service.refreshToken('org', 'brand', 'cred-id'),
        ]);

        expect(outcomes.map((outcome) => outcome.status)).toEqual([
          'rejected',
          'rejected',
        ]);
        expect(activitiesService.record).toHaveBeenCalledOnce();
      });
    });
  });

  // searchRecentTweets

  describe('searchRecentTweets', () => {
    it('returns sorted tweets with author info', async () => {
      mockV2Search.mockResolvedValue({
        data: {
          data: [
            {
              author_id: 'u1',
              created_at: '2024-01-01T00:00:00Z',
              id: 'tweet1',
              public_metrics: {
                like_count: 5,
                quote_count: 1,
                reply_count: 2,
                retweet_count: 3,
              },
              text: 'Hello world',
            },
            {
              author_id: 'u2',
              created_at: '2024-01-02T00:00:00Z',
              id: 'tweet2',
              public_metrics: {
                like_count: 1,
                quote_count: 0,
                reply_count: 0,
                retweet_count: 0,
              },
              text: 'Low engagement',
            },
          ],
        },
        includes: {
          users: [
            { id: 'u1', name: 'Alice', username: 'alice' },
            { id: 'u2', name: 'Bob', username: 'bob' },
          ],
        },
      });

      const results = await service.searchRecentTweets('test query');

      // Should be sorted by engagement descending
      expect(results[0].id).toBe('tweet1');
      expect(results[0].authorName).toBe('Alice');
      expect(results[0].engagement).toBe(8); // 5 likes + 3 retweets
      expect(results[1].id).toBe('tweet2');
      expect(results).toHaveLength(2);
    });

    it('returns empty array when data is empty', async () => {
      mockV2Search.mockResolvedValue({ data: { data: [] }, includes: {} });

      const results = await service.searchRecentTweets('empty');

      expect(results).toEqual([]);
    });

    it('returns empty array when data property is absent', async () => {
      mockV2Search.mockResolvedValue({});

      const results = await service.searchRecentTweets('no-data');

      expect(results).toEqual([]);
    });

    it('uses defaults (maxResults=10, sortOrder=relevancy)', async () => {
      mockV2Search.mockResolvedValue({});

      await service.searchRecentTweets('query');

      expect(mockV2Search).toHaveBeenCalledWith(
        'query',
        expect.objectContaining({ max_results: 10, sort_order: 'relevancy' }),
      );
    });

    it('propagates errors', async () => {
      mockV2Search.mockRejectedValue(new Error('Search failed'));

      await expect(service.searchRecentTweets('q')).rejects.toThrow(
        'Search failed',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  // getUserByUsername

  describe('getUserByUsername', () => {
    it('returns user data on success', async () => {
      mockV2Get.mockResolvedValue({
        data: {
          id: 'uid1',
          name: 'Test User',
          public_metrics: { followers_count: 1000 },
          username: 'testuser',
        },
      });

      const user = await service.getUserByUsername('testuser');

      expect(user).toEqual({
        followersCount: 1000,
        id: 'uid1',
        name: 'Test User',
        username: 'testuser',
      });
    });

    it('strips leading @ from username', async () => {
      mockV2Get.mockResolvedValue({
        data: { id: 'uid2', name: 'At User', username: 'atuser' },
      });

      await service.getUserByUsername('@atuser');

      expect(mockV2Get).toHaveBeenCalledWith(
        'users/by/username/atuser',
        expect.any(Object),
      );
    });

    it('returns null when API returns no data', async () => {
      mockV2Get.mockResolvedValue({ data: undefined });

      const result = await service.getUserByUsername('ghost');

      expect(result).toBeNull();
    });

    it('propagates errors', async () => {
      mockV2Get.mockRejectedValue(new Error('Network error'));

      await expect(service.getUserByUsername('user')).rejects.toThrow(
        'Network error',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('getUserTimelineByUsername', () => {
    it('retains exact organic impressions and native media identity for explicitly requested own-account capture', async () => {
      mockV2Get
        .mockResolvedValueOnce({ data: { id: 'uid-1', username: 'brand' } })
        .mockResolvedValueOnce({
          data: [
            {
              id: 'text',
              author_id: 'uid-1',
              text: 'Text',
              organic_metrics: { impression_count: 0 },
            },
            {
              id: 'image',
              author_id: 'uid-1',
              text: 'Image',
              attachments: { media_keys: ['photo-1'] },
              organic_metrics: { impression_count: 100 },
            },
            {
              id: 'carousel',
              author_id: 'uid-1',
              text: 'Carousel',
              attachments: { media_keys: ['photo-1', 'photo-2'] },
            },
            {
              id: 'video',
              author_id: 'uid-1',
              text: 'Video',
              attachments: { media_keys: ['video-1'] },
            },
            {
              id: 'missing-media',
              author_id: 'uid-1',
              text: 'Unknown',
              attachments: { media_keys: ['unknown'] },
            },
            {
              id: 'missing-author',
              text: 'No actual author ID',
              organic_metrics: { impression_count: 1000 },
            },
            {
              id: 'foreign-author',
              author_id: 'foreign',
              text: 'Foreign',
              organic_metrics: { impression_count: 1000 },
            },
          ],
          includes: {
            media: [
              { media_key: 'photo-1', type: 'photo' },
              { media_key: 'photo-2', type: 'photo' },
              { media_key: 'video-1', type: 'video' },
            ],
          },
        });
      const tweets = await service.getUserTimelineByUsername('brand', {
        accessToken: 'fake-token',
        captureBreakoutEvidence: true,
      });
      expect(mockV2Get).toHaveBeenNthCalledWith(
        2,
        'users/uid-1/tweets',
        expect.objectContaining({
          expansions: 'author_id,attachments.media_keys',
          'media.fields': 'type,url,preview_image_url,variants',
          'tweet.fields': expect.stringContaining('organic_metrics'),
        }),
      );
      expect(tweets.map((tweet) => tweet.nativeFormat)).toEqual([
        'text',
        'image',
        'carousel',
        'video',
        undefined,
        'text',
        'text',
      ]);
      expect(tweets[0]).toMatchObject({
        nativeAuthorVerified: true,
        breakoutExposures: {
          impressions: {
            availability: 'observed',
            value: 0,
            scope: 'organic',
            source: 'twitter:post:organic_metrics.impression_count',
          },
        },
      });
      expect(tweets[5].nativeAuthorVerified).toBe(false);
      expect(tweets[6].nativeAuthorVerified).toBe(false);
      expect(tweets[1].attachmentMediaKeys).toEqual(['photo-1']);
    });

    it('preserves the ordinary request field set without requesting restricted organic metrics', async () => {
      mockV2Get
        .mockResolvedValueOnce({ data: { id: 'uid-1', username: 'brand' } })
        .mockResolvedValueOnce({
          data: [{ id: 'text', author_id: 'uid-1', text: 'Text' }],
        });
      const tweets = await service.getUserTimelineByUsername('brand');
      expect(mockV2Get).toHaveBeenNthCalledWith(
        2,
        'users/uid-1/tweets',
        expect.objectContaining({
          expansions: 'author_id,attachments.media_keys',
          'media.fields': 'type,url,preview_image_url,variants',
          'tweet.fields':
            'created_at,public_metrics,author_id,referenced_tweets,in_reply_to_user_id,conversation_id,attachments,lang',
        }),
      );
      expect(tweets[0]).not.toHaveProperty('breakoutExposures');
      expect(tweets[0]).not.toHaveProperty('nativeAuthorVerified');
    });

    it('maps photo and video attachments onto the signal media fields', async () => {
      mockV2Get
        .mockResolvedValueOnce({ data: { id: 'uid-1', username: 'creator' } })
        .mockResolvedValueOnce({
          data: [
            { id: 'text', author_id: 'uid-1', text: 'Text' },
            {
              attachments: { media_keys: ['photo-1'] },
              author_id: 'uid-1',
              id: 'photo',
              text: 'Photo',
            },
            {
              attachments: { media_keys: ['video-1'] },
              author_id: 'uid-1',
              id: 'video',
              text: 'Video',
            },
          ],
          includes: {
            media: [
              {
                media_key: 'photo-1',
                type: 'photo',
                url: 'https://pbs.twimg.com/media/photo.jpg',
              },
              {
                media_key: 'video-1',
                preview_image_url: 'https://pbs.twimg.com/poster.jpg',
                type: 'video',
                variants: [
                  {
                    bit_rate: 256000,
                    content_type: 'video/mp4',
                    url: 'https://video.twimg.com/low.mp4',
                  },
                  {
                    content_type: 'application/x-mpegURL',
                    url: 'https://video.twimg.com/stream.m3u8',
                  },
                  {
                    bit_rate: 2176000,
                    content_type: 'video/mp4',
                    url: 'https://video.twimg.com/high.mp4',
                  },
                ],
              },
            ],
          },
        });

      const tweets = await service.getUserTimelineByUsername('creator');

      expect(
        tweets.map(({ contentType, mediaUrls, thumbnailUrl }) => ({
          contentType,
          mediaUrls,
          thumbnailUrl,
        })),
      ).toEqual([
        { contentType: 'tweet', mediaUrls: [], thumbnailUrl: undefined },
        {
          contentType: 'image',
          mediaUrls: ['https://pbs.twimg.com/media/photo.jpg'],
          thumbnailUrl: 'https://pbs.twimg.com/media/photo.jpg',
        },
        {
          contentType: 'video',
          mediaUrls: ['https://video.twimg.com/high.mp4'],
          thumbnailUrl: 'https://pbs.twimg.com/poster.jpg',
        },
      ]);
    });

    it('requests and maps the profile image onto each tweet', async () => {
      mockV2Get
        .mockResolvedValueOnce({
          data: {
            id: 'uid-1',
            name: 'Vincent e/acc',
            profile_image_url:
              'https://pbs.twimg.com/profile_images/abc_normal.jpg',
            public_metrics: { followers_count: 106 },
            username: 'vincentshipsit',
          },
        })
        .mockResolvedValueOnce({
          data: [
            {
              author_id: 'uid-1',
              id: 'tweet-1',
              public_metrics: {
                like_count: 4,
                reply_count: 1,
                retweet_count: 0,
              },
              text: 'Ship it.',
            },
          ],
          includes: {
            users: [
              {
                id: 'uid-1',
                name: 'Vincent e/acc',
                profile_image_url:
                  'https://pbs.twimg.com/profile_images/abc_normal.jpg',
                public_metrics: { followers_count: 106 },
                username: 'vincentshipsit',
              },
            ],
          },
        });

      const tweets = await service.getUserTimelineByUsername('vincentshipsit', {
        maxResults: 25,
      });

      expect(mockV2Get).toHaveBeenNthCalledWith(
        1,
        'users/by/username/vincentshipsit',
        { 'user.fields': 'public_metrics,profile_image_url' },
      );
      expect(mockV2Get).toHaveBeenNthCalledWith(
        2,
        'users/uid-1/tweets',
        expect.objectContaining({
          'user.fields': 'username,name,public_metrics,profile_image_url',
        }),
      );
      expect(tweets).toEqual([
        expect.objectContaining({
          authorAvatarUrl:
            'https://pbs.twimg.com/profile_images/abc_normal.jpg',
          authorName: 'Vincent e/acc',
          authorUsername: 'vincentshipsit',
          id: 'tweet-1',
          text: 'Ship it.',
        }),
      ]);
    });
  });

  // getFollowers

  describe('getFollowers', () => {
    it('returns mapped followers list', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            id: 'f1',
            name: 'Follower One',
            public_metrics: { followers_count: 50 },
            username: 'fone',
          },
          {
            id: 'f2',
            name: 'Follower Two',
            public_metrics: { followers_count: 200 },
            username: 'ftwo',
          },
        ],
      });

      const followers = await service.getFollowers('uid1');

      expect(followers).toHaveLength(2);
      expect(followers[0]).toEqual({
        followersCount: 50,
        id: 'f1',
        name: 'Follower One',
        username: 'fone',
      });
    });

    it('caps maxResults at 100', async () => {
      mockV2Get.mockResolvedValue({ data: [] });

      await service.getFollowers('uid1', { maxResults: 999 });

      expect(mockV2Get).toHaveBeenCalledWith(
        'users/uid1/followers',
        expect.objectContaining({ max_results: 100 }),
      );
    });

    it('propagates errors', async () => {
      mockV2Get.mockRejectedValue(new Error('Followers error'));

      await expect(service.getFollowers('uid1')).rejects.toThrow(
        'Followers error',
      );
    });
  });

  // getTweetLikingUsers

  describe('getTweetLikingUsers', () => {
    it('returns users who liked a tweet', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            id: 'liker1',
            name: 'Liker',
            public_metrics: { followers_count: 10 },
            username: 'liker1',
          },
        ],
      });

      const result = await service.getTweetLikingUsers('tweet123');

      expect(result).toHaveLength(1);
      expect(result[0].username).toBe('liker1');
      expect(mockV2Get).toHaveBeenCalledWith(
        'tweets/tweet123/liking_users',
        expect.any(Object),
      );
    });

    it('propagates errors', async () => {
      mockV2Get.mockRejectedValue(new Error('Liking users error'));

      await expect(service.getTweetLikingUsers('tid')).rejects.toThrow(
        'Liking users error',
      );
    });
  });

  // getTweetRetweetedBy

  describe('getTweetRetweetedBy', () => {
    it('returns users who retweeted a tweet', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            id: 'rt1',
            name: 'Retweeter',
            public_metrics: { followers_count: 300 },
            username: 'retweeter',
          },
        ],
      });

      const result = await service.getTweetRetweetedBy('tweet456');

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('rt1');
      expect(mockV2Get).toHaveBeenCalledWith(
        'tweets/tweet456/retweeted_by',
        expect.any(Object),
      );
    });

    it('propagates errors', async () => {
      mockV2Get.mockRejectedValue(new Error('Retweeted-by error'));

      await expect(service.getTweetRetweetedBy('tid')).rejects.toThrow(
        'Retweeted-by error',
      );
    });
  });

  // getTrends

  describe('getTrends (error branches)', () => {
    it('returns empty array on access-level error (code 453)', async () => {
      const err = { code: 453, message: 'access level error' };
      mockV2Get.mockRejectedValue(err);

      // Reassign client
      (service as unknown as Record<string, unknown>).twitterClient = {
        v2: { get: mockV2Get },
      };

      const result = await service.getTrends('org', 'brand');

      expect(result).toEqual([]);
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('requires X API credits'),
        expect.anything(),
        expect.anything(),
      );
    });

    it('returns empty array on 403 status error', async () => {
      mockV2Get.mockRejectedValue({
        message: 'Forbidden',
        status: 403,
      });

      (service as unknown as Record<string, unknown>).twitterClient = {
        v2: { get: mockV2Get },
      };

      const result = await service.getTrends('org', 'brand');

      expect(result).toEqual([]);
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('requires X API credits'),
        expect.anything(),
        expect.anything(),
      );
    });

    it('returns empty array and logs error on generic failure', async () => {
      mockV2Get.mockRejectedValue(new Error('Unknown trends error'));

      (service as unknown as Record<string, unknown>).twitterClient = {
        v2: { get: mockV2Get },
      };

      const result = await service.getTrends();

      expect(result).toEqual([]);
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  // sendCommentReplyDm

  describe('sendCommentReplyDm (error path)', () => {
    it('propagates error when DM send fails', async () => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        makeCredential() as unknown as import('@api/collections/credentials/schemas/credential.schema').CredentialDocument,
      );
      mockV2SendDmInConversation.mockRejectedValue(new Error('DM failed'));

      await expect(
        service.sendCommentReplyDm('org', 'brand', 'recipient', 'hi'),
      ).rejects.toThrow('DM failed');
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  // uploadMedia

  describe('uploadMedia', () => {
    beforeEach(() => {
      vi.mocked(safeFetch).mockImplementation(
        async () => new Response(new TextEncoder().encode('img')),
      );
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        makeCredential() as unknown as import('@api/collections/credentials/schemas/credential.schema').CredentialDocument,
      );
    });

    it.each([
      'http://127.0.0.1/internal',
      'http://media.internal:9000/ingredients/images/item',
    ])(
      'rejects a raw workflow destination %s before media upload or tweeting',
      async (mediaUrl) => {
        const error = new Error('Destination resolves private');
        vi.mocked(safeFetch).mockRejectedValue(error);
        httpService.get.mockReturnValue(of({ data: Buffer.from('img') }));
        mockV2UploadMedia.mockResolvedValue('media');
        mockV2Tweet.mockResolvedValue({ data: { id: 'tweet' } });
        await expect(
          service.uploadMedia(
            'org',
            'brand',
            [mediaUrl],
            'caption',
            'image/jpeg',
          ),
        ).rejects.toBe(error);
        expect(mockV2UploadMedia).not.toHaveBeenCalled();
        expect(mockV2Tweet).not.toHaveBeenCalled();
      },
    );

    it('routes a signed public media URL through the guard without granting publisher trust', async () => {
      const mediaUrl = 'https://public.example/image?signature=valid';
      httpService.get.mockReturnValue(of({ data: Buffer.from('img') }));
      mockV2UploadMedia.mockResolvedValue('media');
      mockV2Tweet.mockResolvedValue({ data: { id: 'tweet' } });
      await expect(
        service.uploadMedia(
          'org',
          'brand',
          [mediaUrl],
          'caption',
          'image/jpeg',
        ),
      ).resolves.toBe('tweet');
      expect(safeFetch).toHaveBeenCalledWith(
        mediaUrl,
        { signal: expect.any(AbortSignal) },
        { allowedSchemes: ['http:', 'https:'] },
      );
      expect(mockV2UploadMedia).toHaveBeenCalledWith(Buffer.from('img'), {
        media_type: 'image/jpeg',
      });
    });

    it('forwards explicit internal publisher provenance through the service facade', async () => {
      const mediaUrl =
        'http://media.internal:9000/ingredients/images/key?signature=valid';
      mockV2UploadMedia.mockResolvedValue('media');
      mockV2Tweet.mockResolvedValue({ data: { id: 'tweet' } });
      await expect(
        service.uploadMedia(
          'org',
          'brand',
          [mediaUrl],
          'caption',
          'image/jpeg',
          undefined,
          {},
          'credential',
          'publisher',
        ),
      ).resolves.toBe('tweet');
      expect(safeFetch).toHaveBeenCalledWith(
        mediaUrl,
        { signal: expect.any(AbortSignal) },
        {
          allowedSchemes: ['http:', 'https:'],
          allowedOrigins: ['http://media.internal:9000'],
          allowPrivateNetwork: true,
        },
      );
    });

    it('uploads a single image and returns tweet ID', async () => {
      httpService.get.mockReturnValue(of({ data: Buffer.from('img') }));
      mockV2UploadMedia.mockResolvedValue('media-id-1');
      mockV2Tweet.mockResolvedValue({ data: { id: 'tweet-abc' } });

      const tweetId = await service.uploadMedia(
        'org',
        'brand',
        ['https://example.com/img.jpg'],
        'My caption',
        'image/jpeg',
      );

      expect(tweetId).toBe('tweet-abc');
      expect(mockV2Tweet).toHaveBeenCalledWith(
        'My caption',
        expect.objectContaining({ media: { media_ids: ['media-id-1'] } }),
      );
    });

    it('uploads multiple images (carousel) and includes all media IDs', async () => {
      httpService.get.mockReturnValue(of({ data: Buffer.from('img') }));
      mockV2UploadMedia
        .mockResolvedValueOnce('mid-1')
        .mockResolvedValueOnce('mid-2')
        .mockResolvedValueOnce('mid-3');
      mockV2Tweet.mockResolvedValue({ data: { id: 'tweet-carousel' } });

      const tweetId = await service.uploadMedia(
        'org',
        'brand',
        [
          'https://example.com/a.jpg',
          'https://example.com/b.jpg',
          'https://example.com/c.jpg',
        ],
        'Carousel',
        'image/jpeg',
      );

      expect(tweetId).toBe('tweet-carousel');
      expect(mockV2Tweet).toHaveBeenCalledWith(
        'Carousel',
        expect.objectContaining({
          media: { media_ids: ['mid-1', 'mid-2', 'mid-3'] },
        }),
      );
    });

    it('includes quote_tweet_id when provided', async () => {
      httpService.get.mockReturnValue(of({ data: Buffer.from('img') }));
      mockV2UploadMedia.mockResolvedValue('mid-qt');
      mockV2Tweet.mockResolvedValue({ data: { id: 'quoted-tweet' } });

      await service.uploadMedia(
        'org',
        'brand',
        ['https://example.com/img.jpg'],
        'Quote',
        'image/jpeg',
        'original-tweet-id',
      );

      expect(mockV2Tweet).toHaveBeenCalledWith(
        'Quote',
        expect.objectContaining({ quote_tweet_id: 'original-tweet-id' }),
      );
    });

    it('publishes 20 images as one tweet, in order', async () => {
      const ids = Array.from({ length: 20 }, (_, index) => `mid-${index}`);
      httpService.get.mockReturnValue(of({ data: Buffer.from('img') }));
      for (const id of ids) mockV2UploadMedia.mockResolvedValueOnce(id);
      mockV2Tweet.mockResolvedValue({ data: { id: 'tweet-20' } });

      await service.uploadMedia(
        'org',
        'brand',
        ids.map((id) => `https://example.com/${id}.jpg`),
        'Carousel',
        'image/jpeg',
      );

      expect(mockV2Tweet).toHaveBeenCalledTimes(1);
      expect(mockV2Tweet).toHaveBeenCalledWith(
        'Carousel',
        expect.objectContaining({ media: { media_ids: ids } }),
      );
    });

    it.each([
      ['21 images', 21, 'image/jpeg', 'X (Twitter) allows at most 20'],
      ['5 videos', 5, 'video/mp4', 'X (Twitter) allows at most 4'],
    ] as const)('refuses %s before uploading anything', async (...args) => {
      const [, count, mediaType, message] = args;
      const urls = Array.from({ length: count }, (_, index) => `${index}`);

      await expect(
        service.uploadMedia('org', 'brand', urls, 'Too many', mediaType),
      ).rejects.toThrow(message);
      expect(mockV2UploadMedia).not.toHaveBeenCalled();
    });

    it('propagates upload error', async () => {
      httpService.get.mockReturnValue(of({ data: Buffer.from('img') }));
      mockV2UploadMedia.mockRejectedValue(new Error('Upload failed'));

      await expect(
        service.uploadMedia(
          'org',
          'brand',
          ['https://example.com/img.jpg'],
          'Fail',
          'image/jpeg',
        ),
      ).rejects.toThrow('Upload failed');
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  // postTweet

  describe('postTweet', () => {
    beforeEach(() => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        makeCredential() as unknown as import('@api/collections/credentials/schemas/credential.schema').CredentialDocument,
      );
    });

    it('posts a plain tweet and returns tweet ID', async () => {
      mockV2Tweet.mockResolvedValue({ data: { id: 'new-tweet-id' } });

      const id = await service.postTweet('org', 'brand', 'Hello world');

      expect(id).toBe('new-tweet-id');
      expect(mockV2Tweet).toHaveBeenCalledWith('Hello world', {});
    });

    it('posts a reply when inReplyToTweetId is provided', async () => {
      mockV2Tweet.mockResolvedValue({ data: { id: 'reply-id' } });

      await service.postTweet('org', 'brand', 'Reply text', 'parent-tweet-id');

      expect(mockV2Tweet).toHaveBeenCalledWith(
        'Reply text',
        expect.objectContaining({
          reply: { in_reply_to_tweet_id: 'parent-tweet-id' },
        }),
      );
    });

    it('propagates errors', async () => {
      mockV2Tweet.mockRejectedValue(new Error('Post failed'));

      await expect(service.postTweet('org', 'brand', 'Bad')).rejects.toThrow(
        'Post failed',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  // getMediaAnalytics

  describe('getMediaAnalytics', () => {
    it('uses an OAuth2 user client with private metrics when accessToken provided', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            id: 'tid',
            public_metrics: {
              bookmark_count: 3,
              like_count: 10,
              quote_count: 2,
              reply_count: 1,
              retweet_count: 4,
            },
          },
        ],
      });

      const result = await service.getMediaAnalytics('tid', 'user-at');

      expect(TwitterApi).toHaveBeenCalledWith('user-at');
      expect(mockV2Get).toHaveBeenCalledWith(
        'tweets',
        expect.objectContaining({
          'tweet.fields':
            'public_metrics,non_public_metrics,organic_metrics,promoted_metrics,attachments',
        }),
      );
      expect(mockV2Get).toHaveBeenCalledWith('users/me', {
        'user.fields': 'pinned_tweet_id,public_metrics',
      });
      expect(result.likes).toBe(10);
      expect(result.retweets).toBe(4);
    });

    it('detects video media type', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            public_metrics: {
              bookmark_count: 0,
              like_count: 0,
              quote_count: 0,
              reply_count: 0,
              retweet_count: 0,
            },
          },
        ],
        includes: {
          media: [{ public_metrics: { view_count: 9999 }, type: 'video' }],
        },
      });

      const result = await service.getMediaAnalytics('vid-tweet');

      expect(result.mediaType).toBe('video');
      expect(result.views).toBe(9999);
    });

    it('detects image media type', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            public_metrics: {
              bookmark_count: 0,
              like_count: 0,
              quote_count: 0,
              reply_count: 0,
              retweet_count: 0,
            },
          },
        ],
        includes: { media: [{ type: 'photo' }] },
      });

      const result = await service.getMediaAnalytics('img-tweet');

      expect(result.mediaType).toBe('image');
    });

    it('detects mixed media type when multiple types present', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            public_metrics: {
              bookmark_count: 0,
              like_count: 0,
              quote_count: 0,
              reply_count: 0,
              retweet_count: 0,
            },
          },
        ],
        includes: { media: [{ type: 'photo' }, { type: 'video' }] },
      });

      const result = await service.getMediaAnalytics('mixed-tweet');

      expect(result.mediaType).toBe('mixed');
    });

    it('calculates engagement rate when impressions are present via organic_metrics', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            organic_metrics: { impression_count: 1000 },
            public_metrics: {
              bookmark_count: 0,
              like_count: 50,
              quote_count: 5,
              reply_count: 10,
              retweet_count: 10,
            },
          },
        ],
      });

      const result = await service.getMediaAnalytics('engaged-tweet');

      expect(result.impressions).toBe(1000);
      expect(result.engagementRate).toBeGreaterThan(0);
    });

    it('throws on rate-limit error (code 429)', async () => {
      const rateLimitError = {
        code: 429,
        headers: {
          'x-rate-limit-limit': '100',
          'x-rate-limit-remaining': '0',
          'x-rate-limit-reset': String(Math.floor(Date.now() / 1000) + 900),
        },
      };
      mockV2Get.mockRejectedValue(rateLimitError);

      await expect(
        service.getMediaAnalytics('rate-limited-tweet'),
      ).rejects.toEqual(expect.objectContaining({ code: 429 }));
      expect(loggerService.warn).toHaveBeenCalled();
    });

    it('throws on rate-limit error with rateLimit property', async () => {
      const rateLimitError = {
        rateLimit: {
          limit: '100',
          remaining: '0',
          reset: String(Math.floor(Date.now() / 1000) + 300),
        },
      };
      mockV2Get.mockRejectedValue(rateLimitError);

      await expect(service.getMediaAnalytics('rate-tweet-2')).rejects.toEqual(
        expect.objectContaining({ rateLimit: expect.any(Object) }),
      );
    });

    it('logs error and throws on non-rate-limit failure', async () => {
      const apiError = new Error('Internal Twitter error');
      mockV2Get.mockRejectedValue(apiError);

      await expect(service.getMediaAnalytics('err-tweet')).rejects.toThrow(
        'Internal Twitter error',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  // getMediaAnalyticsBatch

  describe('getMediaAnalyticsBatch', () => {
    it('returns empty Map when given empty array', async () => {
      const result = await service.getMediaAnalyticsBatch([]);

      expect(result).toBeInstanceOf(Map);
      expect(result.size).toBe(0);
    });

    it('throws when more than 100 tweet IDs provided', async () => {
      const ids = Array.from({ length: 101 }, (_, i) => `id${i}`);

      await expect(service.getMediaAnalyticsBatch(ids)).rejects.toThrow(
        'Twitter API supports maximum 100 tweet IDs per request',
      );
    });

    it('returns analytics map for a batch of tweets', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            id: 't1',
            public_metrics: {
              bookmark_count: 1,
              like_count: 10,
              quote_count: 0,
              reply_count: 2,
              retweet_count: 3,
            },
          },
          {
            id: 't2',
            public_metrics: {
              bookmark_count: 0,
              like_count: 5,
              quote_count: 1,
              reply_count: 0,
              retweet_count: 0,
            },
          },
        ],
        includes: { media: [] },
      });

      const result = await service.getMediaAnalyticsBatch(['t1', 't2']);

      expect(result.size).toBe(2);
      expect(result.get('t1')).toEqual(
        expect.objectContaining({ comments: 2, likes: 10, retweets: 3 }),
      );
      expect(result.get('t2')).toEqual(expect.objectContaining({ likes: 5 }));
    });

    it('handles tweets with media attachments in batch', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            attachments: { media_keys: ['mk1'] },
            id: 'video-tweet',
            public_metrics: {
              bookmark_count: 0,
              like_count: 0,
              quote_count: 0,
              reply_count: 0,
              retweet_count: 0,
            },
          },
        ],
        includes: {
          media: [
            {
              media_key: 'mk1',
              public_metrics: { view_count: 5000 },
              type: 'video',
            },
          ],
        },
      });

      const result = await service.getMediaAnalyticsBatch(['video-tweet']);
      const analytics = result.get('video-tweet');

      expect(analytics?.mediaType).toBe('video');
      expect(analytics?.views).toBe(5000);
    });

    it('uses an OAuth2 user client when accessToken provided', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            id: 'x1',
            public_metrics: {
              bookmark_count: 0,
              like_count: 1,
              quote_count: 0,
              reply_count: 0,
              retweet_count: 0,
            },
          },
        ],
      });

      const result = await service.getMediaAnalyticsBatch(['x1'], 'user-at');

      expect(TwitterApi).toHaveBeenCalledWith('user-at');
      expect(result.size).toBe(1);
    });

    it('throws on rate-limit (code 429)', async () => {
      const rateLimitError = {
        code: 429,
        headers: {
          'x-rate-limit-reset': String(Math.floor(Date.now() / 1000) + 60),
        },
      };
      mockV2Get.mockRejectedValue(rateLimitError);

      await expect(service.getMediaAnalyticsBatch(['tid'])).rejects.toEqual(
        expect.objectContaining({ code: 429 }),
      );
      expect(loggerService.warn).toHaveBeenCalled();
    });

    it('logs and throws on non-rate-limit error', async () => {
      mockV2Get.mockRejectedValue(new Error('Batch fetch failed'));

      await expect(service.getMediaAnalyticsBatch(['tid'])).rejects.toThrow(
        'Batch fetch failed',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('getTweetById', () => {
    it('returns a mapped tweet from the bearer client', async () => {
      mockV2SingleTweet.mockResolvedValue({
        data: {
          author_id: 'u1',
          created_at: '2026-08-01T00:00:00.000Z',
          id: '99999',
          public_metrics: {
            like_count: 3,
            reply_count: 1,
            retweet_count: 2,
          },
          text: 'quoted',
        },
        includes: {
          users: [{ id: 'u1', username: 'someone' }],
        },
      });

      const tweet = await service.getTweetById('99999');

      expect(tweet).toMatchObject({
        authorUsername: 'someone',
        id: '99999',
        likeCount: 3,
        text: 'quoted',
        url: 'https://x.com/someone/status/99999',
      });
    });

    it('returns the full text of a post longer than 280 characters', async () => {
      const full = `${'long '.repeat(80)}ending`;
      mockV2SingleTweet.mockImplementation(
        async (_id: string, options: { 'tweet.fields': string[] }) => ({
          data: {
            id: '1',
            text: `${full.slice(0, 279)}…`,
            ...(options['tweet.fields'].includes('note_tweet')
              ? { note_tweet: { text: full } }
              : {}),
          },
        }),
      );

      expect((await service.getTweetById('1')).text).toBe(full);
    });

    it('throws when the tweet payload is incomplete', async () => {
      mockV2SingleTweet.mockResolvedValue({ data: { id: '1' } });

      await expect(service.getTweetById('1')).rejects.toThrow(
        'Tweet not found or incomplete response',
      );
    });

    it('propagates API errors instead of returning empty data', async () => {
      mockV2SingleTweet.mockRejectedValue(
        new Error('403 Client Forbidden — access level'),
      );

      await expect(service.getTweetById('1')).rejects.toThrow(
        '403 Client Forbidden — access level',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('repostTweet', () => {
    beforeEach(() => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        makeCredential() as unknown as import('@api/collections/credentials/schemas/credential.schema').CredentialDocument,
      );
    });

    it('retweets through the connected account without commentary', async () => {
      mockV2Me.mockResolvedValue({ data: { id: 'user-1' } });
      mockV2Retweet.mockResolvedValue({ data: { retweeted: true } });

      const result = await service.repostTweet('org', 'brand', '55555');

      expect(result).toEqual({ reposted: true, tweetId: '55555' });
      expect(mockV2Retweet).toHaveBeenCalledWith('user-1', '55555');
    });

    it('propagates API errors', async () => {
      mockV2Me.mockRejectedValue(
        new Error('403 Client Forbidden — access level'),
      );

      await expect(
        service.repostTweet('org', 'brand', '55555'),
      ).rejects.toThrow('403 Client Forbidden — access level');
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('mentions credential lifecycle', () => {
    const now = new Date('2026-10-18T08:00:00.000Z');
    const validCredential = (overrides: Record<string, unknown> = {}) =>
      makeCredential({
        accessTokenExpiry: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        externalId: 'account-id',
        ...overrides,
      });

    function storeCredential(overrides: Record<string, unknown> = {}) {
      let stored = validCredential(overrides);
      credentialsService.findOne.mockImplementation(async () => stored);
      credentialsService.patch.mockImplementation(
        async (_id: string, patch: Record<string, unknown>) => {
          stored = { ...stored, ...patch };
          return stored;
        },
      );
      return stored;
    }

    const readPage = () =>
      service.listMentionsPage('org', 'brand', {}, 'cred-id');

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(now);
      vi.mocked(TwitterApi).mockClear();
      mockV2Get.mockReset().mockResolvedValue({ data: [] });
      mockRefreshOAuth2Token.mockReset().mockResolvedValue({
        accessToken: 'fresh-access',
        expiresIn: 7200,
        refreshToken: 'fresh-refresh',
        scope: 'tweet.read users.read',
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('reads five pages without refreshing an already-valid connected account', async () => {
      storeCredential();
      const defaultClient = service.twitterClient;
      for (let index = 0; index < 5; index++) {
        mockV2Get.mockResolvedValueOnce({
          data: [],
          ...(index < 4 ? { meta: { next_token: `page-${index + 2}` } } : {}),
        });
      }

      let paginationToken: string | undefined;
      for (let index = 0; index < 5; index++) {
        const page = await service.listMentionsPage(
          'org',
          'brand',
          { limit: 100, paginationToken, sinceId: '1800000000000000000' },
          'cred-id',
        );
        paginationToken = page.nextToken;
      }

      expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
      expect(credentialsService.patch).not.toHaveBeenCalled();
      expect(credentialsService.resolveBrandAccount).toHaveBeenCalledTimes(5);
      expect(credentialsService.resolveBrandAccount).toHaveBeenCalledWith({
        brandId: 'brand',
        credentialId: 'cred-id',
        isDisconnectedIncluded: true,
        organizationId: 'org',
        platform: 'twitter',
      });
      expect(mockV2Get).toHaveBeenCalledTimes(5);
      expect(mockV2Get).toHaveBeenNthCalledWith(
        5,
        'users/account-id/mentions',
        expect.objectContaining({
          max_results: 100,
          pagination_token: 'page-5',
          since_id: '1800000000000000000',
        }),
      );
      expect(vi.mocked(TwitterApi).mock.calls).toEqual(
        Array.from({ length: 5 }, () => ['decrypted:enc-access-token']),
      );
      expect(service.twitterClient).toBe(defaultClient);
      expect(paginationToken).toBeUndefined();
    });

    it.each([
      {
        state: 'expired',
        overrides: { accessTokenExpiry: new Date(now.getTime() - 1) },
      },
      { state: 'disconnected', overrides: { isConnected: false } },
    ])(
      'refreshes the $state account once, then reads its persisted valid token',
      async ({ overrides }) => {
        storeCredential(overrides);

        for (let index = 0; index < 5; index++) await readPage();

        expect(mockRefreshOAuth2Token).toHaveBeenCalledOnce();
        expect(credentialsService.patch).toHaveBeenCalledOnce();
        expect(credentialsService.resolveBrandAccount).toHaveBeenCalledTimes(6);
        expect(credentialsService.patch).toHaveBeenCalledWith(
          'cred-id',
          expect.objectContaining({
            accessToken: 'fresh-access',
            accessTokenExpiry: new Date(now.getTime() + 7200 * 1000),
            isConnected: true,
            refreshToken: 'fresh-refresh',
          }),
        );
        expect(mockV2Get).toHaveBeenCalledTimes(5);
        expect(vi.mocked(TwitterApi).mock.calls.at(-1)).toEqual([
          'decrypted:fresh-access',
        ]);
      },
    );

    it.each([
      { state: 'missing expiry', overrides: { accessTokenExpiry: undefined } },
      { state: 'null expiry', overrides: { accessTokenExpiry: null } },
      { state: 'invalid expiry', overrides: { accessTokenExpiry: 'invalid' } },
      {
        state: 'exact refresh boundary',
        overrides: {
          accessTokenExpiry: new Date(now.getTime() + 15 * 60 * 1000),
        },
      },
      {
        state: 'inside refresh boundary',
        overrides: {
          accessTokenExpiry: new Date(now.getTime() + 14 * 60 * 1000),
        },
      },
      { state: 'missing access token', overrides: { accessToken: null } },
    ])(
      'retains the existing refresh policy for $state',
      async ({ overrides }) => {
        storeCredential(overrides);

        await readPage();

        expect(mockRefreshOAuth2Token).toHaveBeenCalledOnce();
        expect(credentialsService.patch).toHaveBeenCalledOnce();
        expect(mockV2Get).toHaveBeenCalledOnce();
      },
    );

    it('does not refresh just beyond the existing fifteen-minute buffer', async () => {
      storeCredential({
        accessTokenExpiry: new Date(now.getTime() + 15 * 60 * 1000 + 1),
      });

      await readPage();

      expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
      expect(credentialsService.patch).not.toHaveBeenCalled();
    });

    it('does not invent an expiry when a refresh response omits expiresIn', async () => {
      storeCredential({ accessTokenExpiry: undefined });
      mockRefreshOAuth2Token.mockResolvedValue({
        accessToken: 'fresh-access',
        refreshToken: 'fresh-refresh',
        scope: 'tweet.read',
      });

      await readPage();
      await readPage();

      expect(mockRefreshOAuth2Token).toHaveBeenCalledTimes(2);
      expect(mockV2Get).toHaveBeenCalledTimes(2);
    });

    it('preserves reconnection failure without a refresh token, even with future expiry', async () => {
      storeCredential({ refreshToken: null });

      await expect(readPage()).rejects.toThrow(
        'Twitter credential requires reconnection',
      );

      expect(credentialsService.patchIfUnchanged).toHaveBeenCalledOnce();
      expect(credentialsService.patchIfUnchanged).toHaveBeenCalledWith(
        'cred-id',
        expect.any(String),
        expect.any(Date),
        { isConnected: false },
      );
      expect(activitiesService.record).toHaveBeenCalledOnce();
      expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
      expect(mockV2Get).not.toHaveBeenCalled();
    });

    it('re-resolves every page and stops when the named credential disappears', async () => {
      credentialsService.findOne
        .mockResolvedValueOnce(validCredential())
        .mockResolvedValueOnce(null);
      credentialsService.patch.mockResolvedValue(validCredential());

      await readPage();
      await expect(readPage()).rejects.toThrow('Twitter credential not found');

      expect(credentialsService.resolveBrandAccount).toHaveBeenCalledTimes(2);
      expect(credentialsService.findBrandAccounts).not.toHaveBeenCalled();
      expect(mockV2Get).toHaveBeenCalledOnce();
      expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
    });

    it('does not dispatch mentions when the resolved account has no externalId', async () => {
      storeCredential({ externalId: null });

      await expect(readPage()).rejects.toThrow('missing externalId');

      expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
      expect(mockV2Get).not.toHaveBeenCalled();
    });

    it('does not guess an account when the brand fallback is ambiguous', async () => {
      credentialsService.findBrandAccounts.mockResolvedValue([
        validCredential(),
        validCredential({ id: 'other-credential' }),
      ]);

      await expect(service.listMentionsPage('org', 'brand')).rejects.toThrow(
        'pass an explicit credentialId',
      );

      expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
      expect(mockV2Get).not.toHaveBeenCalled();
    });

    it('preserves disconnect activity and gives reconnect guidance after rejection', async () => {
      storeCredential({ accessTokenExpiry: null });
      const error = Object.assign(new Error('refresh failed'), {
        code: 400,
        data: { error: 'invalid_grant' },
      });
      mockRefreshOAuth2Token.mockRejectedValue(error);

      await expect(readPage()).rejects.toThrow(
        'Please reconnect your X account.',
      );

      expect(credentialsService.patchIfUnchanged).toHaveBeenCalledOnce();
      expect(activitiesService.record).toHaveBeenCalledOnce();
      expect(mockV2Get).not.toHaveBeenCalled();
    });

    it('does not read a page when refreshed credentials cannot be persisted', async () => {
      storeCredential({ accessTokenExpiry: null });
      const error = new Error('persistence failed');
      credentialsService.patch.mockRejectedValueOnce(error);

      await expect(readPage()).rejects.toBe(error);

      // A persistence failure is not a rejected grant: stay connected.
      expect(credentialsService.patch).toHaveBeenCalledOnce();
      expect(activitiesService.record).not.toHaveBeenCalled();
      expect(mockV2Get).not.toHaveBeenCalled();
    });

    it.each([401, 403, 429])(
      'propagates %s once without a new refresh or retry',
      async (status) => {
        storeCredential();
        const error = Object.assign(new Error('provider failure'), {
          code: status,
        });
        mockV2Get.mockRejectedValue(error);

        await expect(readPage()).rejects.toBe(error);

        expect(mockV2Get).toHaveBeenCalledOnce();
        expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
        expect(credentialsService.patch).not.toHaveBeenCalled();
      },
    );

    it('keeps concurrent account clients local to their resolved tokens', async () => {
      const defaultClient = service.twitterClient;
      credentialsService.patch.mockImplementation(
        async (id: string, patch: Record<string, unknown>) =>
          validCredential({
            id,
            externalId: id === 'cred-b' ? 'account-b' : 'account-id',
            ...patch,
          }),
      );
      credentialsService.findOne
        .mockResolvedValueOnce(validCredential({ accessToken: 'token-a' }))
        .mockResolvedValueOnce(
          validCredential({
            accessToken: 'token-b',
            externalId: 'account-b',
            id: 'cred-b',
          }),
        );

      await Promise.all([
        readPage(),
        service.listMentionsPage('org-b', 'brand-b', {}, 'cred-b'),
      ]);

      expect(vi.mocked(TwitterApi).mock.calls).toEqual([
        ['decrypted:token-a'],
        ['decrypted:token-b'],
      ]);
      expect(mockV2Get.mock.calls.map(([path]) => path)).toEqual([
        'users/account-id/mentions',
        'users/account-b/mentions',
      ]);
      expect(service.twitterClient).toBe(defaultClient);
      expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
    });

    it('reuses a valid token for the other inbox operations', async () => {
      storeCredential();
      const refresh = vi.spyOn(service, 'refreshToken');
      const valid = vi.spyOn(service, 'getValidCredential');
      vi.spyOn(service, 'getTweetReplies').mockResolvedValue([]);
      mockV2SendDmInConversation.mockResolvedValue({});

      await service.listPostReplies('org', 'brand', 'tweet-id', {}, 'cred-id');
      await service.listDirectMessages('org', 'brand', {}, 'cred-id');
      await service.sendCommentReplyDm(
        'org',
        'brand',
        'recipient',
        'hello',
        'cred-id',
      );

      expect(refresh).not.toHaveBeenCalled();
      expect(valid).toHaveBeenCalledTimes(3);
      expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
    });

    it('publishes with a valid token without rotating the refresh token', async () => {
      storeCredential();
      mockV2Tweet.mockResolvedValue({ data: { id: 'tweet-valid' } });

      await expect(
        service.postTweet('org', 'brand', 'hello', undefined, {}, 'cred-id'),
      ).resolves.toBe('tweet-valid');

      expect(mockRefreshOAuth2Token).not.toHaveBeenCalled();
      expect(credentialsService.patch).not.toHaveBeenCalled();
      expect(vi.mocked(TwitterApi).mock.calls.at(-1)).toEqual([
        'decrypted:enc-access-token',
      ]);
    });

    it('refreshes once before publishing with an expiring token', async () => {
      storeCredential({ accessTokenExpiry: new Date(now.getTime() + 60_000) });
      mockV2Tweet.mockResolvedValue({ data: { id: 'tweet-refreshed' } });

      await service.postTweet(
        'org',
        'brand',
        'hello',
        undefined,
        {},
        'cred-id',
      );

      expect(mockRefreshOAuth2Token).toHaveBeenCalledOnce();
      expect(vi.mocked(TwitterApi).mock.calls.at(-1)).toEqual([
        'decrypted:fresh-access',
      ]);
    });
  });

  describe('listMentions', () => {
    const recordedMentions = {
      data: [
        {
          author_id: '2244994945',
          conversation_id: '1980000000000000001',
          created_at: '2026-08-01T10:00:00.000Z',
          id: '1980000000000000001',
          text: 'Just tried @genfeedai for launch replies',
        },
        {
          author_id: 'brand-user-id',
          conversation_id: '1980000000000000003',
          created_at: '2026-08-01T10:02:00.000Z',
          id: '1980000000000000003',
          text: 'Thanks for the mention',
        },
        {
          author_id: '783214',
          conversation_id: '1970000000000000009',
          created_at: '2026-08-01T10:05:00.000Z',
          id: '1980000000000000002',
          referenced_tweets: [
            { id: '1970000000000000009', type: 'replied_to' },
          ],
          text: '@genfeedai does this work with LinkedIn too?',
        },
      ],
      includes: {
        users: [
          { id: '2244994945', name: 'Taylor', username: 'taylor' },
          { id: '783214', name: 'Jordan', username: 'jordan' },
          { id: 'brand-user-id', name: 'Genfeed', username: 'genfeedai' },
        ],
      },
    };

    beforeEach(() => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        makeCredential({
          accessToken: 'enc-access-token',
          externalId: 'brand-user-id',
        }) as unknown as import('@api/collections/credentials/schemas/credential.schema').CredentialDocument,
      );
    });

    it('maps a recorded mentions payload and drops the brand account tweets', async () => {
      mockV2Get.mockResolvedValue(recordedMentions);

      const result = await service.listMentions('org', 'brand', {
        limit: 25,
        sinceId: '1970000000000000000',
      });

      expect(mockV2Get).toHaveBeenCalledWith('users/brand-user-id/mentions', {
        expansions: 'author_id',
        max_results: 25,
        since_id: '1970000000000000000',
        'tweet.fields':
          'author_id,created_at,conversation_id,referenced_tweets,in_reply_to_user_id',
        'user.fields': 'username,name,profile_image_url',
      });
      expect(result).toEqual([
        {
          authorAvatarUrl: undefined,
          authorId: '2244994945',
          authorName: 'Taylor',
          authorUsername: 'taylor',
          conversationId: '1980000000000000001',
          createdAt: new Date('2026-08-01T10:00:00.000Z'),
          inReplyToId: null,
          text: 'Just tried @genfeedai for launch replies',
          tweetId: '1980000000000000001',
        },
        {
          authorAvatarUrl: undefined,
          authorId: '783214',
          authorName: 'Jordan',
          authorUsername: 'jordan',
          conversationId: '1970000000000000009',
          createdAt: new Date('2026-08-01T10:05:00.000Z'),
          inReplyToId: '1970000000000000009',
          text: '@genfeedai does this work with LinkedIn too?',
          tweetId: '1980000000000000002',
        },
      ]);
    });

    it('propagates a rate-limit so the ingest cursor is kept', async () => {
      mockV2Get.mockRejectedValue({
        message: 'Too Many Requests',
        status: 429,
      });

      await expect(service.listMentions('org', 'brand')).rejects.toEqual(
        expect.objectContaining({ status: 429 }),
      );
    });

    it('pages with pagination_token and returns the next token', async () => {
      mockV2Get.mockResolvedValue({
        ...recordedMentions,
        meta: { next_token: 'page-3' },
      });

      const page = await service.listMentionsPage('org', 'brand', {
        limit: 100,
        paginationToken: 'page-2',
        sinceId: '1970000000000000000',
      });

      expect(mockV2Get).toHaveBeenCalledWith(
        'users/brand-user-id/mentions',
        expect.objectContaining({
          max_results: 100,
          pagination_token: 'page-2',
          since_id: '1970000000000000000',
        }),
      );
      expect(page.nextToken).toBe('page-3');
      expect(page.tweets).toHaveLength(2);
    });

    it('omits nextToken on the last page', async () => {
      mockV2Get.mockResolvedValue(recordedMentions);

      const page = await service.listMentionsPage('org', 'brand');

      expect(page).not.toHaveProperty('nextToken');
    });
  });

  describe('listDirectMessages', () => {
    beforeEach(() => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        makeCredential({
          accessToken: 'enc-access-token',
          externalId: 'brand-user-id',
        }) as unknown as import('@api/collections/credentials/schemas/credential.schema').CredentialDocument,
      );
    });

    it('maps a recorded DM events payload and drops outbound sends', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            created_at: '2026-08-01T11:00:00.000Z',
            dm_conversation_id: 'x-dm-thread-1',
            event_type: 'MessageCreate',
            id: 'x-dm-1',
            sender_id: '2244994945',
            text: 'Can we chat about pricing?',
          },
          {
            created_at: '2026-08-01T11:01:00.000Z',
            dm_conversation_id: 'x-dm-thread-1',
            event_type: 'MessageCreate',
            id: 'x-dm-own',
            sender_id: 'brand-user-id',
            text: 'Yes — sending a note',
          },
        ],
        includes: {
          users: [
            { id: '2244994945', name: 'Taylor', username: 'taylor' },
            { id: 'brand-user-id', name: 'Genfeed', username: 'genfeedai' },
          ],
        },
      });

      const result = await service.listDirectMessages('org', 'brand', {
        paginationToken: 'cursor-1',
      });

      expect(mockV2Get).toHaveBeenCalledWith(
        'dm_events',
        expect.objectContaining({
          event_types: 'MessageCreate',
          pagination_token: 'cursor-1',
        }),
      );
      expect(result).toEqual({
        threads: [
          {
            conversationId: 'x-dm-thread-1',
            messages: [
              {
                createdAt: new Date('2026-08-01T11:00:00.000Z'),
                messageId: 'x-dm-1',
                senderId: '2244994945',
                senderName: 'Taylor',
                senderUsername: 'taylor',
                text: 'Can we chat about pricing?',
              },
            ],
            participantExternalId: '2244994945',
            participantName: 'Taylor',
            participantUsername: 'taylor',
          },
        ],
      });
    });

    it('returns the provider next token so ingestion can page older DMs', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            created_at: '2026-08-01T11:00:00.000Z',
            dm_conversation_id: 'x-dm-thread-1',
            event_type: 'MessageCreate',
            id: 'x-dm-1',
            sender_id: '2244994945',
            text: 'Can we chat about pricing?',
          },
        ],
        includes: {
          users: [{ id: '2244994945', name: 'Taylor', username: 'taylor' }],
        },
        meta: { next_token: 'x-dm-next-1', result_count: 1 },
      });

      const result = await service.listDirectMessages('org', 'brand');

      expect(result.nextToken).toBe('x-dm-next-1');
      expect(result.threads).toHaveLength(1);
    });
  });

  describe('listPostReplies', () => {
    beforeEach(() => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        makeCredential({
          accessToken: 'enc-access-token',
          externalId: 'brand-user-id',
        }) as unknown as import('@api/collections/credentials/schemas/credential.schema').CredentialDocument,
      );
    });

    it('marks replies by the account and drops its own thread segments', async () => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            author_id: '2244994945',
            created_at: '2026-08-01T10:10:00.000Z',
            id: '1980000000000000101',
            referenced_tweets: [
              { id: '1970000000000000100', type: 'replied_to' },
            ],
            text: 'Shipping this week?',
          },
          {
            author_id: 'brand-user-id',
            created_at: '2026-08-01T10:11:00.000Z',
            id: '1980000000000000102',
            referenced_tweets: [
              { id: '1970000000000000100', type: 'replied_to' },
            ],
            in_reply_to_user_id: '2244994945',
            text: 'Thanks — shipping Friday',
          },
          {
            author_id: 'brand-user-id',
            created_at: '2026-08-01T10:01:00.000Z',
            id: '1980000000000000103',
            in_reply_to_user_id: 'brand-user-id',
            referenced_tweets: [
              { id: '1970000000000000100', type: 'replied_to' },
            ],
            text: 'Launch tweet, part two',
          },
          {
            author_id: 'brand-user-id',
            created_at: '2026-08-01T10:00:00.000Z',
            id: '1970000000000000100',
            text: 'Launch tweet',
          },
        ],
        includes: {
          users: [
            { id: '2244994945', name: 'Taylor', username: 'taylor' },
            { id: 'brand-user-id', name: 'Genfeed', username: 'genfeedai' },
          ],
        },
      });

      const result = await service.listPostReplies(
        'org',
        'brand',
        '1970000000000000100',
        { limit: 25, sinceId: '1970000000000000000' },
      );

      expect(mockV2Get).toHaveBeenCalledWith(
        'tweets/search/recent',
        expect.objectContaining({
          query: 'conversation_id:1970000000000000100',
          since_id: '1970000000000000000',
        }),
      );
      expect(result).toEqual([
        {
          authorId: '2244994945',
          authorName: 'Taylor',
          authorUsername: 'taylor',
          conversationId: '1970000000000000100',
          createdAt: new Date('2026-08-01T10:10:00.000Z'),
          inReplyToId: '1970000000000000100',
          text: 'Shipping this week?',
          tweetId: '1980000000000000101',
        },
        {
          authorId: 'brand-user-id',
          authorName: 'Genfeed',
          authorUsername: 'genfeedai',
          conversationId: '1970000000000000100',
          createdAt: new Date('2026-08-01T10:11:00.000Z'),
          inReplyToId: '1970000000000000100',
          isOwn: true,
          text: 'Thanks — shipping Friday',
          tweetId: '1980000000000000102',
        },
      ]);
    });
  });

  describe('listConversationReplies', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;

    beforeEach(() => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        makeCredential({
          accessToken: 'enc-access-token',
          externalId: 'brand-user-id',
        }) as unknown as import('@api/collections/credentials/schemas/credential.schema').CredentialDocument,
      );
    });

    it.each([
      ['recent search', 2, 'tweets/search/recent'],
      ['the full archive', 20, 'tweets/search/all'],
    ])('reads several conversations from %s', async (_name, days, path) => {
      mockV2Get.mockResolvedValue({
        data: [
          {
            author_id: '2244994945',
            conversation_id: 'post-1',
            created_at: '2026-08-01T10:10:00.000Z',
            id: 'reply-1',
            text: 'Nice',
          },
          {
            author_id: 'brand-user-id',
            conversation_id: 'post-2',
            created_at: '2026-08-01T10:09:00.000Z',
            id: 'segment-1',
            in_reply_to_user_id: 'brand-user-id',
            text: 'Part two',
          },
        ],
        includes: { users: [{ id: '2244994945', username: 'taylor' }] },
        meta: { next_token: 'more' },
      });

      const page = await service.listConversationReplies('org', 'brand', {
        conversationIds: ['post-1', 'post-2'],
        from: new Date(Date.now() - days * DAY_MS),
        limit: 3,
        to: new Date('2026-12-01T10:00:00.900Z'),
      });

      expect(mockV2Get).toHaveBeenCalledWith(
        path,
        expect.objectContaining({
          end_time: '2026-12-01T10:00:00Z',
          max_results: 10,
          query: 'is:reply (conversation_id:post-1 OR conversation_id:post-2)',
        }),
      );
      // The dropped segment was returned, so it was paid for.
      expect(page).toMatchObject({
        billedPosts: 2,
        billedUsers: 1,
        hasMore: true,
        oldestAt: new Date('2026-08-01T10:09:00.000Z'),
        tweets: [{ conversationId: 'post-1', tweetId: 'reply-1' }],
      });
    });
  });
});
