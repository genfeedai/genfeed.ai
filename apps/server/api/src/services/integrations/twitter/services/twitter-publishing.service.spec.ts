const mockUploadMedia = vi.fn();
const mockPost = vi.fn();
const mockTweet = vi.fn();

vi.mock('twitter-api-v2', () => ({
  TwitterApi: vi.fn(function TwitterApiMock() {
    return {
      v2: {
        post: mockPost,
        tweet: mockTweet,
        uploadMedia: mockUploadMedia,
      },
    };
  }),
}));

vi.mock('@libs/security/destination-guard', () => ({ safeFetch: vi.fn() }));

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((val: string) => `decrypted-${val}`) },
}));

vi.mock(
  '@api/services/integrations/twitter/services/twitter-media-download.util',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/services/integrations/twitter/services/twitter-media-download.util')
    >()),
    downloadTwitterImage: vi.fn(),
    downloadTwitterMedia: vi.fn(),
  }),
);

import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { TwitterSocialAdapter } from '@api/collections/workflows/services/adapters/twitter-social.adapter';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import {
  downloadTwitterImage,
  downloadTwitterMedia,
} from '@api/services/integrations/twitter/services/twitter-media-download.util';
import {
  TwitterArticleMediaScopeError,
  TwitterPublishingService,
} from '@api/services/integrations/twitter/services/twitter-publishing.service';
import { TwitterResponseMapper } from '@api/services/integrations/twitter/services/twitter-response.mapper';
import { XArticleValidationError } from '@api/services/integrations/twitter/utils/x-article-content-state.util';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { safeFetch } from '@libs/security/destination-guard';

describe('TwitterPublishingService (X Articles)', () => {
  let service: TwitterPublishingService;
  let resolveCredential: ReturnType<
    typeof vi.fn<
      (
        organizationId: string,
        brandId: string,
        credentialId?: string,
      ) => Promise<{
        accessToken?: string | null;
        grantedScopes?: readonly string[] | null;
        grantedScopesCapturedAt?: Date | string | null;
      }>
    >
  >;
  let logger: MockLogger;

  beforeEach(() => {
    vi.clearAllMocks();
    logger = createMockLogger();
    resolveCredential = vi.fn(async () => ({
      accessToken: 'enc-token',
      grantedScopes: ['tweet.read', 'tweet.write', 'media.write'],
      grantedScopesCapturedAt: new Date('2026-12-01T00:00:00.000Z'),
    }));
    service = new TwitterPublishingService(
      'https://api.test/ingredients',
      logger,
      resolveCredential,
    );
  });

  describe('uploadArticleImage', () => {
    it('downloads and uploads an image with media_category tweet_image', async () => {
      const buffer = Buffer.from('png-bytes');
      vi.mocked(downloadTwitterImage).mockResolvedValue({
        buffer,
        mediaType: 'image/png',
      });
      mockUploadMedia.mockResolvedValue('media-999');

      const mediaId = await service.uploadArticleImage(
        'org-1',
        'brand-1',
        'https://cdn.example.com/cover.png',
        'cred-1',
      );

      expect(mediaId).toBe('media-999');
      expect(mockUploadMedia).toHaveBeenCalledWith(buffer, {
        media_category: 'tweet_image',
        media_type: 'image/png',
      });
    });

    it('throws TwitterArticleMediaScopeError when captured OAuth scopes lack media.write', async () => {
      resolveCredential.mockResolvedValue({
        accessToken: 'enc-token',
        grantedScopes: ['tweet.read', 'tweet.write', 'users.read'],
        grantedScopesCapturedAt: new Date('2026-12-01T00:00:00.000Z'),
      });

      await expect(
        service.uploadArticleImage(
          'org-1',
          'brand-1',
          'https://cdn.example.com/cover.png',
          'cred-1',
        ),
      ).rejects.toThrow(TwitterArticleMediaScopeError);
      expect(downloadTwitterImage).not.toHaveBeenCalled();
      expect(mockUploadMedia).not.toHaveBeenCalled();
    });

    it('allows upload when grantedScopesCapturedAt is null (legacy credential)', async () => {
      resolveCredential.mockResolvedValue({
        accessToken: 'enc-token',
        grantedScopes: [],
        grantedScopesCapturedAt: null,
      });
      vi.mocked(downloadTwitterImage).mockResolvedValue({
        buffer: Buffer.from('jpg-bytes'),
        mediaType: 'image/jpeg',
      });
      mockUploadMedia.mockResolvedValue('media-legacy');

      await expect(
        service.uploadArticleImage(
          'org-1',
          'brand-1',
          'https://cdn.example.com/cover.jpg',
          'cred-1',
        ),
      ).resolves.toBe('media-legacy');
    });
  });

  describe('createArticleDraft', () => {
    it('validates and posts to articles/draft', async () => {
      mockPost.mockResolvedValue({
        data: { id: '189000111', title: 'My X Article' },
      });

      const result = await service.createArticleDraft(
        'org-1',
        'brand-1',
        {
          content_state: {
            blocks: [{ text: 'Hello X Articles.', type: 'unstyled' }],
            entities: [],
          },
          cover_media: {
            media_category: 'tweet_image',
            media_id: 'media-1',
          },
          title: 'My X Article',
        },
        'cred-1',
      );

      expect(result).toEqual({ id: '189000111', title: 'My X Article' });
      expect(mockPost).toHaveBeenCalledWith('articles/draft', {
        content_state: {
          blocks: [{ text: 'Hello X Articles.', type: 'unstyled' }],
          entities: [],
        },
        cover_media: {
          media_category: 'tweet_image',
          media_id: 'media-1',
        },
        title: 'My X Article',
      });
    });

    it('rejects invalid payloads before calling X', async () => {
      await expect(
        service.createArticleDraft(
          'org-1',
          'brand-1',
          {
            content_state: { blocks: [], entities: [] },
            title: 'Empty',
          },
          'cred-1',
        ),
      ).rejects.toThrow(XArticleValidationError);
      expect(mockPost).not.toHaveBeenCalled();
    });
  });

  describe('publishArticle', () => {
    it('posts to articles/{article_id}/publish and returns postId', async () => {
      mockPost.mockResolvedValue({
        data: { post_id: '1999888777' },
      });

      const result = await service.publishArticle(
        'org-1',
        'brand-1',
        '189000111',
        'cred-1',
      );

      expect(result).toEqual({ postId: '1999888777' });
      expect(mockPost).toHaveBeenCalledWith('articles/189000111/publish');
    });

    it('rejects non-numeric article IDs before calling X', async () => {
      await expect(
        service.publishArticle(
          'org-1',
          'brand-1',
          'bad-id/../../tweets',
          'cred-1',
        ),
      ).rejects.toThrow('Invalid X article ID');
      expect(mockPost).not.toHaveBeenCalled();
    });
  });

  describe('workflow reply', () => {
    it.each([
      ['with an image', 'https://cdn.example.com/reply', 'image/jpeg'],
      ['with a video', 'https://cdn.example.com/reply', 'video/mp4'],
      ['with text only', undefined, undefined],
    ])('answers the post it was given %s', async (_label, mediaUrl, type) => {
      vi.mocked(downloadTwitterMedia).mockResolvedValue(Buffer.from('media'));
      vi.mocked(safeFetch).mockResolvedValue(
        new Response('media', { headers: { 'content-type': type ?? '' } }),
      );
      mockUploadMedia.mockResolvedValue('media-1');
      mockTweet.mockResolvedValue({ data: { id: 'reply-1' } });
      const credentials = {
        findBrandAccounts: vi.fn().mockResolvedValue([
          {
            accessToken: 'enc-token',
            accessTokenExpiry: new Date(Date.now() + 86_400_000),
            id: 'credential-1',
            isConnected: true,
            refreshToken: 'enc-refresh',
          },
        ]),
      } as unknown as CredentialsService;
      const adapter = new TwitterSocialAdapter(
        new TwitterService(
          asConfigService({
            get: vi.fn(),
            ingredientsEndpoint: 'https://api.test/ingredients',
          }),
          logger,
          {} as ActivityRecorderService,
          credentials,
          new TwitterResponseMapper(),
        ),
        credentials,
        logger,
      );

      await adapter.createReplyPublisher()({
        brandId: 'brand-1',
        isAutoSendEnabled: true,
        mediaUrl,
        organizationId: 'org-1',
        platform: 'twitter',
        postId: '1999888777',
        text: 'Nice post',
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowRunId: 'run-1',
        workflowVersionId: 'version-1',
      });

      expect(mockTweet).toHaveBeenCalledExactlyOnceWith('Nice post', {
        ...(mediaUrl ? { media: { media_ids: ['media-1'] } } : {}),
        reply: { in_reply_to_tweet_id: '1999888777' },
      });
      expect(mockUploadMedia.mock.calls).toEqual(
        type ? [[Buffer.from('media'), { media_type: type }]] : [],
      );
    });
  });

  describe('403 policy and spend-cap classification', () => {
    it('logs a warning instead of error on X 403 reply/quote restriction', async () => {
      mockTweet.mockRejectedValue(
        Object.assign(
          new Error(
            'Request failed with code 403 - Authorization Error: You can only reply to or quote posts where you are mentioned or are the author.',
          ),
          {
            code: 403,
            data: {
              detail:
                'You can only reply to or quote posts where you are mentioned or are the author.',
              status: 403,
              title: 'Authorization Error',
              type: 'https://api.x.com/2/problems/not-authorized-for-resource',
            },
          },
        ),
      );

      await expect(
        service.postTweet('org-1', 'brand-1', 'reply text', '12345'),
      ).rejects.toMatchObject({
        isRetryable: false,
        name: 'TwitterProviderError',
        reason: 'reply_restricted',
        statusCode: 403,
      });
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('strips tracking parameters from YouTube links in the tweet text', async () => {
      mockTweet.mockResolvedValue({ data: { id: 'tweet-1' } });

      await service.postTweet(
        'org-1',
        'brand-1',
        'See https://youtu.be/dQw4w9WgXcQ?utm_source=x',
      );

      expect(mockTweet.mock.lastCall?.[0]).toBe(
        'See https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      );
    });

    it('attaches providerBalance on X 403 spend-cap errors', async () => {
      mockTweet.mockRejectedValue(
        Object.assign(
          new Error(
            'Request failed with code 403 - Forbidden: Your monthly spend cap has been reached.',
          ),
          {
            code: 403,
            data: {
              detail: 'Your monthly spend cap has been reached.',
              status: 403,
              title: 'Forbidden',
              type: 'https://api.x.com/2/problems/spend-cap-reached',
            },
          },
        ),
      );

      await expect(
        service.postTweet('org-1', 'brand-1', 'hello'),
      ).rejects.toMatchObject({
        isRetryable: false,
        name: 'TwitterProviderError',
        providerBalance: {
          failure: 'insufficient-credit',
          provider: 'twitter',
        },
        reason: 'spend_cap_reached',
        statusCode: 403,
      });
    });
  });
});
