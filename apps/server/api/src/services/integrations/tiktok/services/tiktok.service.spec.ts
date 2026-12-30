import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import {
  type ConditionalCredentialWriter,
  SERVER_TOKENS,
  type ServerCredentialStore,
} from '@api/server.dependencies';
import {
  type TikTokPublishPost,
  TiktokService,
} from '@api/services/integrations/tiktok/services/tiktok.service';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';
import type { Mock } from 'vitest';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: {
    decrypt: vi.fn((val: string) => val),
    encrypt: vi.fn((val: string) => val),
  },
}));

function buildMockPost(
  overrides: Partial<TikTokPublishPost> = {},
): TikTokPublishPost {
  return {
    description: 'Test video description',
    label: 'Test video',
    ...overrides,
  };
}

function asCredential(value: Partial<CredentialDocument>): CredentialDocument {
  return value as CredentialDocument;
}

describe('TiktokService', () => {
  let service: TiktokService;
  let httpService: HttpService;
  let mockLoggerError: Mock;

  const configMock = asConfigService({
    get: vi.fn((key: string) => {
      if (key === 'TIKTOK_CLIENT_KEY') {
        return 'key';
      }
      if (key === 'TIKTOK_CLIENT_SECRET') {
        return 'secret';
      }
      return '';
    }),
  });

  const credentialsMock = {
    findAll: vi.fn(),
    findBrandAccounts: vi.fn(),
    findConnectedAccounts: vi.fn(),
    findOne: vi.fn().mockResolvedValue({
      accessToken: 'access',
      accessTokenExpiry: new Date(),
    }),
    mergeWarmupSignals: vi.fn().mockResolvedValue(undefined),
    patch: vi.fn().mockResolvedValue({}),
    patchIfUnchanged: vi.fn().mockResolvedValue(true),
    // The service resolves its account through the multi-account resolver;
    // the double answers with whatever `findOne` is primed to return so the
    // existing single-account cases keep describing one connected account.
    resolveBrandAccount: vi.fn(),
  } satisfies ServerCredentialStore & ConditionalCredentialWriter;
  credentialsMock.resolveBrandAccount.mockImplementation(
    (options: { credentialId?: string | null }) =>
      (credentialsMock.findOne as Mock)(options),
  );

  const loggerMock = createMockLogger();

  const httpServiceMock = {
    get: vi.fn(),
    post: vi.fn(),
  } as unknown as HttpService;

  beforeEach(async () => {
    mockLoggerError = vi.fn();
    loggerMock.error = mockLoggerError;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TiktokService,
        { provide: ConfigService, useValue: configMock },
        { provide: SERVER_TOKENS.credentials, useValue: credentialsMock },
        { provide: LoggerService, useValue: loggerMock },
        { provide: HttpService, useValue: httpServiceMock },
      ],
    }).compile();

    service = module.get<TiktokService>(TiktokService);
    httpService = module.get<HttpService>(HttpService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('getPublishStatus', () => {
    it('stops polling when a private post completes without a public ID', async () => {
      (httpService.post as Mock).mockReturnValue(
        of({ data: { data: { status: 'PUBLISH_COMPLETE' } } }),
      );
      expect(
        await service.getPublishStatus('access', 'publish-private', 3, 0),
      ).toEqual({ status: 'PUBLISH_COMPLETE' });
      expect(httpService.post).toHaveBeenCalledTimes(1);
    });

    it('stops polling once an Inbox upload reaches the creator Inbox', async () => {
      (httpService.post as Mock).mockReturnValue(
        of({ data: { data: { status: 'SEND_TO_USER_INBOX' } } }),
      );
      expect(
        await service.getPublishStatus('access', 'publish-inbox', 3, 0),
      ).toEqual({ status: 'SEND_TO_USER_INBOX' });
      expect(httpService.post).toHaveBeenCalledTimes(1);
    });

    it('normalizes TikTok’s documented publicaly_available_post_id field', async () => {
      (httpService.post as Mock).mockReturnValue(
        of({
          data: {
            data: {
              status: 'PUBLISH_COMPLETE',
              publicaly_available_post_id: ['video-123'],
            },
          },
        }),
      );
      expect(
        await service.getPublishStatus('access', 'publish-public', 1, 0),
      ).toEqual(
        expect.objectContaining({ publicly_available_post_id: ['video-123'] }),
      );
    });
  });

  describe('uploadVideo', () => {
    it('sends request and returns data', async () => {
      const mockPost = buildMockPost({ label: 'Test video' });

      // Mock credential selection to avoid token refresh during publish flow.
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        asCredential({ accessToken: 'test-token' }),
      );

      // Mock getCreatorInfo to avoid real API calls
      vi.spyOn(service, 'getCreatorInfo').mockResolvedValue({
        comment_disabled: false,
        creator_avatar_url: '',
        creator_nickname: 'Test',
        creator_username: 'test',
        duet_disabled: false,
        max_video_post_duration_sec: 600,
        privacy_level_options: ['SELF_ONLY'],
        stitch_disabled: false,
      });

      // Mock the HttpService post call
      (httpService.post as Mock).mockReturnValue(
        of({
          data: { data: { publish_id: 'test-id' } },
          status: 200,
        }),
      );

      // Mock the getPublishStatus call
      vi.spyOn(service, 'getPublishStatus').mockResolvedValue({
        publicly_available_post_id: ['post-123'],
        status: 'PUBLISH_COMPLETE',
      } as unknown as import('@genfeedai/contracts/interfaces').ITikTokPublishStatusData);

      const res = await service.uploadVideo(
        'org-id',
        'account-id',
        'http://video.url',
        mockPost,
        { privacyLevel: 'private', musicUsageAccepted: true },
      );

      expect(res.data?.post_id).toEqual('post-123');
      expect(httpService.post).toHaveBeenCalled();
    });

    it('uploads as the account named by credentialId', async () => {
      // A brand with two TikTok accounts publishes as the one the post belongs
      // to, never as whichever account happens to be the brand default.
      const mockPost = buildMockPost({ label: 'Test video' });

      const getValidCredential = vi
        .spyOn(service, 'getValidCredential')
        .mockResolvedValue(asCredential({ accessToken: 'test-token' }));

      vi.spyOn(service, 'getCreatorInfo').mockResolvedValue({
        comment_disabled: false,
        creator_avatar_url: '',
        creator_nickname: 'Test',
        creator_username: 'test',
        duet_disabled: false,
        max_video_post_duration_sec: 600,
        privacy_level_options: ['SELF_ONLY'],
        stitch_disabled: false,
      });

      (httpService.post as Mock).mockReturnValue(
        of({
          data: { data: { publish_id: 'test-id' } },
          status: 200,
        }),
      );

      vi.spyOn(service, 'getPublishStatus').mockResolvedValue({
        publicly_available_post_id: ['post-123'],
        status: 'PUBLISH_COMPLETE',
      } as unknown as import('@genfeedai/contracts/interfaces').ITikTokPublishStatusData);

      await service.uploadVideo(
        'org-id',
        'account-id',
        'http://video.url',
        mockPost,
        { privacyLevel: 'private', musicUsageAccepted: true },
        'credential-42',
      );

      expect(getValidCredential).toHaveBeenCalledWith(
        'org-id',
        'account-id',
        'credential-42',
      );
    });

    it('throws on non-200 response', async () => {
      const mockPost = buildMockPost({ label: 'Test video' });

      // Mock credential selection to avoid token refresh during publish flow.
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        asCredential({ accessToken: 'test-token' }),
      );

      // Mock getCreatorInfo to avoid real API calls
      vi.spyOn(service, 'getCreatorInfo').mockResolvedValue({
        comment_disabled: false,
        creator_avatar_url: '',
        creator_nickname: 'Test',
        creator_username: 'test',
        duet_disabled: false,
        max_video_post_duration_sec: 600,
        privacy_level_options: ['SELF_ONLY'],
        stitch_disabled: false,
      });

      (httpService.post as Mock).mockReturnValue(
        of({
          data: {},
          status: 500,
        }),
      );

      await expect(
        service.uploadVideo(
          'org-id',
          'account-id',
          'http://video.url',
          mockPost,
          { privacyLevel: 'private', musicUsageAccepted: true },
        ),
      ).rejects.toThrow('TikTok API returned non-200 status');

      expect(mockLoggerError).toHaveBeenCalled();
    });
  });

  describe('uploadVideoToInbox', () => {
    it('uploads the video to the connected account Inbox without direct-post polling', async () => {
      const getValidCredential = vi
        .spyOn(service, 'getValidCredential')
        .mockResolvedValue(asCredential({ accessToken: 'test-token' }));
      const getPublishStatus = vi.spyOn(service, 'getPublishStatus');
      (httpService.post as Mock).mockReturnValue(
        of({
          data: { data: { publish_id: 'v_inbox_file~123' } },
          status: 200,
        }),
      );

      const response = await service.uploadVideoToInbox(
        'org-id',
        'brand-id',
        'https://cdn.genfeed.ai/video.mp4',
        'credential-42',
      );

      expect(response.data?.publish_id).toBe('v_inbox_file~123');
      expect(getValidCredential).toHaveBeenCalledWith(
        'org-id',
        'brand-id',
        'credential-42',
      );
      expect(httpService.post).toHaveBeenCalledWith(
        'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',
        {
          source_info: {
            source: 'PULL_FROM_URL',
            video_url: 'https://cdn.genfeed.ai/video.mp4',
          },
        },
        {
          headers: {
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json; charset=UTF-8',
          },
        },
      );
      expect(getPublishStatus).not.toHaveBeenCalled();
    });

    it('rejects an Inbox upload response without a publish id', async () => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        asCredential({ accessToken: 'test-token' }),
      );
      (httpService.post as Mock).mockReturnValue(
        of({ data: { data: {} }, status: 200 }),
      );

      await expect(
        service.uploadVideoToInbox(
          'org-id',
          'brand-id',
          'https://cdn.genfeed.ai/video.mp4',
        ),
      ).rejects.toThrow('TikTok app upload failed: no publish_id returned');
    });
  });

  describe('uploadImage', () => {
    const arrangeUpload = () => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        asCredential({ accessToken: 'test-token' }),
      );

      vi.spyOn(service, 'getCreatorInfo').mockResolvedValue({
        comment_disabled: false,
        creator_avatar_url: '',
        creator_nickname: 'Test',
        creator_username: 'test',
        duet_disabled: false,
        max_video_post_duration_sec: 600,
        privacy_level_options: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'],
        stitch_disabled: false,
      });

      (httpService.post as Mock).mockReturnValue(
        of({
          data: { data: { publish_id: 'test-id' } },
          status: 200,
        }),
      );

      vi.spyOn(service, 'getPublishStatus').mockResolvedValue({
        publicly_available_post_id: ['post-123'],
        status: 'PUBLISH_COMPLETE',
      } as unknown as import('@genfeedai/contracts/interfaces').ITikTokPublishStatusData);
    };

    const photoPostInfo = () =>
      (
        (httpService.post as Mock).mock.calls[0][1] as {
          post_info: { description: string; title: string };
        }
      ).post_info;

    const publishPhoto = (post: TikTokPublishPost) =>
      service.uploadImage(
        'org-id',
        'account-id',
        ['https://cdn.genfeed.ai/photo.jpg'],
        post,
        false,
        { musicUsageAccepted: true, privacyLevel: 'private' },
      );

    it('sends the converted creator caption without promotional text', async () => {
      arrangeUpload();

      await publishPhoto(
        buildMockPost({
          description: '<p>My own caption</p>',
          label: 'Internal title',
        }),
      );

      expect(httpService.post).toHaveBeenCalledWith(
        'https://open.tiktokapis.com/v2/post/publish/content/init/',
        expect.objectContaining({
          media_type: 'PHOTO',
          post_mode: 'DIRECT_POST',
        }),
        expect.any(Object),
      );
      expect(photoPostInfo()).toMatchObject({
        auto_add_music: true,
        brand_content_toggle: false,
        brand_organic_toggle: false,
        description: 'My own caption',
        disable_comment: true,
        privacy_level: 'SELF_ONLY',
        title: 'My own caption',
      });
      expect(JSON.stringify(photoPostInfo())).not.toContain(
        'this will be a #funny photo',
      );
      expect(JSON.stringify(photoPostInfo())).not.toContain(
        'Check out this photo!',
      );
    });

    it('uses the creator label as the title when the converted description is empty', async () => {
      arrangeUpload();

      await publishPhoto(
        buildMockPost({
          description: '<p></p>',
          label: 'Pier at dusk',
        }),
      );

      expect(photoPostInfo()).toMatchObject({
        description: '',
        title: 'Pier at dusk',
      });
    });

    it('uses the converted description as the title when the label is empty', async () => {
      arrangeUpload();

      await publishPhoto(
        buildMockPost({
          description: '<p>Only the caption</p>',
          label: '',
        }),
      );

      expect(photoPostInfo()).toMatchObject({
        description: 'Only the caption',
        title: 'Only the caption',
      });
    });

    it('sends an empty description and title when the creator supplied neither', async () => {
      arrangeUpload();

      await publishPhoto(
        buildMockPost({
          description: null,
          label: null,
        }),
      );

      expect(photoPostInfo()).toMatchObject({
        description: '',
        title: '',
      });
      const payload = JSON.stringify(
        (httpService.post as Mock).mock.calls[0][1],
      );
      expect(payload).not.toContain('this will be a #funny photo');
      expect(payload).not.toContain('Check out this photo!');
    });
  });

  describe('channel target settings', () => {
    /**
     * The composer's choices only reach TikTok through the publish body, so
     * these assert the body rather than any intermediate helper.
     */
    const arrangeUpload = (
      creatorOverrides: Partial<{
        comment_disabled: boolean;
        duet_disabled: boolean;
        privacy_level_options: string[];
        stitch_disabled: boolean;
      }> = {},
    ) => {
      vi.spyOn(service, 'getValidCredential').mockResolvedValue(
        asCredential({ accessToken: 'test-token' }),
      );

      vi.spyOn(service, 'getCreatorInfo').mockResolvedValue({
        comment_disabled: false,
        creator_avatar_url: '',
        creator_nickname: 'Test',
        creator_username: 'test',
        duet_disabled: false,
        max_video_post_duration_sec: 600,
        privacy_level_options: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'],
        stitch_disabled: false,
        ...creatorOverrides,
      });

      (httpService.post as Mock).mockReturnValue(
        of({
          data: { data: { publish_id: 'test-id' } },
          status: 200,
        }),
      );

      vi.spyOn(service, 'getPublishStatus').mockResolvedValue({
        publicly_available_post_id: ['post-123'],
        status: 'PUBLISH_COMPLETE',
      } as unknown as import('@genfeedai/contracts/interfaces').ITikTokPublishStatusData);
    };

    const postInfoOf = () =>
      (
        (httpService.post as Mock).mock.calls[0][1] as {
          post_info: Record<string, unknown>;
        }
      ).post_info;

    it('translates the catalog privacy value to TikTok vocabulary', async () => {
      arrangeUpload();

      await service.uploadVideo(
        'org-id',
        'account-id',
        'http://video.url',
        buildMockPost({ label: 'Test video' }),
        { privacyLevel: 'public', musicUsageAccepted: true },
      );

      expect(postInfoOf().privacy_level).toBe('PUBLIC_TO_EVERYONE');
    });

    it('requires the creator music confirmation before posting', async () => {
      arrangeUpload();
      await expect(
        service.uploadVideo(
          'org-id',
          'account-id',
          'http://video.url',
          buildMockPost({ label: 'Test video' }),
          { privacyLevel: 'private' },
        ),
      ).rejects.toThrow('Music Usage Confirmation');
      expect(httpService.post).not.toHaveBeenCalled();
    });

    it('sends the creator caption and commercial disclosure without adding promotional text', async () => {
      arrangeUpload();
      await service.uploadVideo(
        'org-id',
        'account-id',
        'http://video.url',
        buildMockPost({
          description: '<p>My own caption</p>',
          label: 'Internal title',
        }),
        {
          privacyLevel: 'public',
          musicUsageAccepted: true,
          commercialContent: true,
          yourBrand: true,
        },
      );
      expect(postInfoOf()).toMatchObject({
        title: 'My own caption',
        brand_content_toggle: false,
        brand_organic_toggle: true,
      });
    });

    it('rejects an unavailable privacy selection before initializing a post', async () => {
      arrangeUpload({ privacy_level_options: ['SELF_ONLY'] });
      await expect(
        service.uploadVideo(
          'org-id',
          'account-id',
          'http://video.url',
          buildMockPost({ label: 'Test video' }),
          { privacyLevel: 'public', musicUsageAccepted: true },
        ),
      ).rejects.toMatchObject({
        message:
          'TikTok does not allow "Everyone" for this account. It allows: Only me. Choose one of these and try again.',
        providerCode: 'tiktok_settings_rejected',
      });
      expect(httpService.post).not.toHaveBeenCalled();
    });

    it.each([
      ['a video', 'uploadVideo' as const, 'http://video.url'],
      [
        'a photo carousel',
        'uploadImage' as const,
        ['http://image.url/1', 'http://image.url/2'],
      ],
    ])(
      'leaves a refusal of %s to the one report the publish run makes',
      async (_name, method, media) => {
        arrangeUpload({ privacy_level_options: ['SELF_ONLY'] });
        const settings = { privacyLevel: 'public', musicUsageAccepted: true };
        const post = buildMockPost({ label: 'Test post' });

        await expect(
          method === 'uploadVideo'
            ? service.uploadVideo('org', 'brand', String(media), post, settings)
            : service.uploadImage(
                'org',
                'brand',
                media as string[],
                post,
                false,
                settings,
              ),
        ).rejects.toThrow('does not allow');

        expect(mockLoggerError).not.toHaveBeenCalled();
      },
    );

    it('still reports a fault TikTok never explained', async () => {
      arrangeUpload({ privacy_level_options: [] });

      await expect(
        service.uploadVideo(
          'org-id',
          'account-id',
          'http://video.url',
          buildMockPost({ label: 'Test video' }),
          { privacyLevel: 'public', musicUsageAccepted: true },
        ),
      ).rejects.toThrow('no available privacy levels');

      expect(mockLoggerError).toHaveBeenCalled();
    });

    it('disables the interactions the composer turned off', async () => {
      arrangeUpload();

      await service.uploadVideo(
        'org-id',
        'account-id',
        'http://video.url',
        buildMockPost({ label: 'Test video' }),
        {
          privacyLevel: 'private',
          musicUsageAccepted: true,
          allowComments: false,
          allowDuet: false,
          allowStitch: true,
        },
      );

      expect(postInfoOf()).toMatchObject({
        disable_comment: true,
        disable_duet: true,
        disable_stitch: false,
      });
    });

    it('keeps an account-disabled interaction disabled even when the composer allows it', async () => {
      // The account restriction is a ceiling, not a default.
      arrangeUpload({ comment_disabled: true });

      await service.uploadVideo(
        'org-id',
        'account-id',
        'http://video.url',
        buildMockPost({ label: 'Test video' }),
        {
          privacyLevel: 'private',
          musicUsageAccepted: true,
          allowComments: true,
        },
      );

      expect(postInfoOf().disable_comment).toBe(true);
    });

    it('keeps interactions disabled until the creator opts in', async () => {
      arrangeUpload();

      await service.uploadVideo(
        'org-id',
        'account-id',
        'http://video.url',
        buildMockPost({ label: 'Test video' }),
        { privacyLevel: 'private', musicUsageAccepted: true },
      );

      expect(postInfoOf()).toMatchObject({
        disable_comment: true,
        disable_duet: true,
        disable_stitch: true,
      });
    });
  });

  describe('refreshToken', () => {
    it('refreshes token and saves credentials', async () => {
      (credentialsMock.findOne as Mock).mockResolvedValue({
        id: 'credential-id',
        refreshToken: 'ref',
      });

      (httpService.post as Mock).mockReturnValue(
        of({
          data: {
            access_token: 'nac',
            expires_in: 10,
            refresh_token: 'nref',
            refresh_expires_in: 20,
          },
        }),
      );

      (credentialsMock.patch as Mock).mockResolvedValue({
        id: 'credential-id',
        accessToken: 'nac',
        isConnected: true,
        oauthTokenHash: null,
        refreshToken: 'nref',
      });

      const result = await service.refreshToken(testId('org'), testId('brand'));

      expect(result).toEqual(
        expect.objectContaining({
          accessToken: 'nac',
          id: 'credential-id',
          oauthTokenHash: '',
        }),
      );
      expect(httpService.post).toHaveBeenCalled();
      expect(credentialsMock.patch).toHaveBeenCalledWith('credential-id', {
        accessToken: 'nac',
        accessTokenExpiry: expect.any(Date),
        isConnected: true,
        refreshToken: 'nref',
        refreshTokenExpiry: expect.any(Date),
      });
    });

    it('disconnects the account when the provider refuses a refresh token nobody else replaced', async () => {
      (credentialsMock.findOne as Mock).mockResolvedValue({
        id: 'credential-id',
        refreshToken: 'ref',
      });
      (httpService.post as Mock).mockReturnValue(
        throwError(() =>
          Object.assign(new Error('refused'), {
            response: { data: { error: 'invalid_grant' }, status: 400 },
          }),
        ),
      );

      vi.useFakeTimers();
      try {
        const refresh = expect(
          service.refreshToken('org-id', 'brand-id'),
        ).rejects.toThrow('refused');
        await vi.runAllTimersAsync();
        await refresh;
      } finally {
        vi.useRealTimers();
      }
      expect(credentialsMock.patchIfUnchanged).toHaveBeenCalledWith(
        'credential-id',
        'org-id',
        expect.any(Date),
        { isConnected: false },
      );
    });

    it('keeps the account connected when the disconnect loses to a refresh that stored a new token', async () => {
      const unchanged = {
        accessToken: 'old-access',
        id: 'credential-id',
        isConnected: true,
        refreshToken: 'ref',
        updatedAt: new Date('2026-12-03T10:00:00.000Z'),
      };
      // The refresh, the disconnect's own read and its two reads see the row
      // as it was; the peer's write lands before the disconnect matches.
      (credentialsMock.findOne as Mock)
        .mockResolvedValueOnce(unchanged)
        .mockResolvedValueOnce(unchanged)
        .mockResolvedValueOnce(unchanged)
        .mockResolvedValueOnce(unchanged)
        .mockResolvedValue({
          ...unchanged,
          accessToken: 'fresh-access',
          refreshToken: 'rotated-ref',
          updatedAt: new Date('2026-12-03T10:00:01.000Z'),
        });
      (credentialsMock.patchIfUnchanged as Mock).mockResolvedValueOnce(false);
      (httpService.post as Mock).mockReturnValue(
        throwError(() =>
          Object.assign(new Error('refused'), {
            response: { data: { error: 'invalid_grant' }, status: 400 },
          }),
        ),
      );

      vi.useFakeTimers();
      try {
        const refresh = service.refreshToken('org-id', 'brand-id');
        await vi.runAllTimersAsync();
        await expect(refresh).resolves.toMatchObject({
          accessToken: 'fresh-access',
          refreshToken: 'rotated-ref',
        });
      } finally {
        vi.useRealTimers();
      }
      expect(credentialsMock.patch).not.toHaveBeenCalled();
    });

    it('uses the tokens another refresh stored when its own was refused after the rotation', async () => {
      (credentialsMock.findOne as Mock)
        .mockResolvedValueOnce({ id: 'credential-id', refreshToken: 'ref' })
        .mockResolvedValue({
          accessToken: 'fresh-access',
          id: 'credential-id',
          refreshToken: 'rotated-ref',
        });
      (httpService.post as Mock).mockReturnValue(
        throwError(() =>
          Object.assign(new Error('refused'), {
            response: { data: { error: 'invalid_grant' }, status: 400 },
          }),
        ),
      );

      const result = await service.refreshToken('org-id', 'brand-id');

      expect(result).toMatchObject({
        accessToken: 'fresh-access',
        id: 'credential-id',
      });
      expect(credentialsMock.patch).not.toHaveBeenCalled();
    });

    it('throws when no refresh token exists', async () => {
      (credentialsMock.findOne as Mock).mockResolvedValue(undefined);

      await expect(
        service.refreshToken(testId('org'), testId('brand')),
      ).rejects.toThrow('No refresh token available');
    });

    it('persists the exact scopes returned by token refresh through an atomic merge', async () => {
      (credentialsMock.findOne as Mock).mockResolvedValue({
        id: 'credential-id',
        refreshToken: 'ref',
        warmupSignals: { connectedDays: 2 },
      });
      (httpService.post as Mock).mockReturnValue(
        of({
          data: {
            access_token: 'nac',
            expires_in: 10,
            refresh_token: 'nref',
            refresh_expires_in: 20,
            scope: 'video.list,user.info.basic,video.list',
          },
        }),
      );
      (credentialsMock.patch as Mock).mockResolvedValue({
        id: 'credential-id',
        oauthTokenHash: null,
      });

      await service.refreshToken('org-id', 'brand-id');

      // The scope observation merges its own key in the database; rewriting
      // the whole warmupSignals object from the pre-refresh read would drop
      // evidence persisted concurrently by other warmup writers.
      expect(credentialsMock.patch).toHaveBeenCalledWith(
        'credential-id',
        expect.objectContaining({
          grantedScopes: ['user.info.basic', 'video.list'],
          grantedScopesCapturedAt: expect.any(Date),
        }),
      );
      expect(credentialsMock.mergeWarmupSignals).toHaveBeenCalledWith(
        'credential-id',
        'org-id',
        {
          tiktokAuthorization: {
            grantedScopes: ['user.info.basic', 'video.list'],
            observedAt: expect.any(String),
          },
        },
      );
      expect(credentialsMock.patch).toHaveBeenCalledWith(
        'credential-id',
        expect.not.objectContaining({ warmupSignals: expect.anything() }),
      );
    });
  });

  describe('getTiktokInfo', () => {
    it('requests only user fields exposed by the exact granted scopes', async () => {
      (httpService.get as Mock).mockReturnValue(
        of({
          data: {
            data: {
              user: {
                avatar_url: 'https://example.com/avatar.jpg',
                display_name: 'Creator',
                open_id: 'creator-id',
              },
            },
          },
        }),
      );

      await service.getTiktokInfo(
        'org-id',
        'brand-id',
        'access-token',
        'user.info.basic',
      );

      expect(httpService.get).toHaveBeenCalledWith(
        expect.stringContaining('/user/info/'),
        expect.objectContaining({
          params: {
            fields: 'open_id,union_id,avatar_url,display_name',
          },
        }),
      );
    });

    it('returns a deterministic empty profile without requesting when no user.info scope is granted', async () => {
      const result = await service.getTiktokInfo(
        'org-id',
        'brand-id',
        'access-token',
        'video.list,video.publish',
      );

      expect(httpService.get).not.toHaveBeenCalled();
      expect(result).toEqual({
        isConnected: true,
        platform: 'tiktok',
      });
    });

    it('uses the token of the verify flow as it is: it was never encrypted', async () => {
      const refuse = () => {
        throw new Error('not in the supported encrypted format');
      };
      (EncryptionUtil.decrypt as Mock).mockImplementation(refuse);
      (httpService.get as Mock).mockReturnValue(
        of({ data: { data: { user: { open_id: 'creator-id' } } } }),
      );

      try {
        const profile = await service.getTiktokInfo(
          'org-id',
          'brand-id',
          'access-token',
          'user.info.basic',
        );

        expect(profile.userId).toBe('creator-id');
        expect(httpService.get).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            headers: expect.objectContaining({
              Authorization: 'Bearer access-token',
            }),
          }),
        );
      } finally {
        (EncryptionUtil.decrypt as Mock).mockImplementation(
          (value: string) => value,
        );
      }
    });

    it('treats an explicitly empty scope grant as no selectable fields', async () => {
      const result = await service.getTiktokInfo(
        'org-id',
        'brand-id',
        'access-token',
        [],
      );

      expect(httpService.get).not.toHaveBeenCalled();
      expect(result.username).toBeUndefined();
      expect(result.isConnected).toBe(true);
    });
  });

  describe('handleAuthorizationError', () => {
    it('reuses the reconnect lifecycle only for revoked credentials', async () => {
      const revoked = await service.handleAuthorizationError(
        'credential-id',
        {
          response: {
            data: { error: { code: 'access_token_invalid' } },
            status: 401,
          },
        },
        'signal refresh',
      );
      const permissionLimited = await service.handleAuthorizationError(
        'credential-id',
        {
          response: {
            data: { error: { code: 'scope_not_authorized' } },
            status: 401,
          },
        },
        'signal refresh',
      );

      expect(revoked).toBe(true);
      expect(permissionLimited).toBe(false);
      expect(credentialsMock.patch).toHaveBeenCalledTimes(1);
      expect(credentialsMock.patch).toHaveBeenCalledWith('credential-id', {
        isConnected: false,
      });
    });
  });

  describe('getValidCredential', () => {
    it('returns stored credential when access token is not near expiry', async () => {
      (credentialsMock.findOne as Mock).mockResolvedValue({
        accessToken: 'fresh-access',
        accessTokenExpiry: new Date(Date.now() + 60 * 60 * 1000),
        id: 'credential-id',
        oauthTokenHash: '',
        refreshToken: 'refresh-token',
      });

      const refreshSpy = vi.spyOn(service, 'refreshToken');

      const result = await service.getValidCredential('org-id', 'brand-id');

      expect(result.accessToken).toBe('fresh-access');
      expect(result.oauthTokenHash).toBe('');
      expect(refreshSpy).not.toHaveBeenCalled();
    });

    it('refreshes when access token is inside the refresh buffer', async () => {
      (credentialsMock.findOne as Mock).mockResolvedValue({
        accessToken: 'stale-access',
        accessTokenExpiry: new Date(Date.now() + 5 * 60 * 1000),
        id: 'credential-id',
        refreshToken: 'refresh-token',
      });
      const refreshedCredential = asCredential({
        accessToken: 'new-access',
        id: 'credential-id',
        oauthTokenHash: '',
      });
      const refreshSpy = vi
        .spyOn(service, 'refreshToken')
        .mockResolvedValue(refreshedCredential);

      const result = await service.getValidCredential('org-id', 'brand-id');

      expect(refreshSpy).toHaveBeenCalledWith('org-id', 'brand-id', undefined);
      expect(result.accessToken).toBe('new-access');
    });
  });

  describe('getTrends', () => {
    it('returns empty trends without credentials', async () => {
      (credentialsMock.findOne as Mock).mockResolvedValue(null);

      const result = await service.getTrends('o', 'a');

      expect(result).toEqual([]);
      expect(httpService.get).not.toHaveBeenCalled();
    });

    it('does not mislabel connected account uploads as public trend hashtags', async () => {
      (credentialsMock.findOne as Mock).mockResolvedValue({
        accessToken: 'access',
        isConnected: true,
      });
      expect(await service.getTrends('o', 'a')).toEqual([]);
      expect(httpService.get).not.toHaveBeenCalled();
      expect(httpService.post).not.toHaveBeenCalled();
    });
  });

  describe('getMediaAnalytics', () => {
    it('returns stats', async () => {
      (credentialsMock.findOne as Mock).mockResolvedValue({
        accessToken: 'tok',
        accessTokenExpiry: new Date(Date.now() + 60 * 60 * 1000),
        id: 'credential-id',
        oauthTokenHash: '',
      });

      (httpService.post as Mock).mockReturnValue(
        of({
          data: {
            data: {
              videos: [
                {
                  id: 'v',
                  comment_count: 1,
                  download_count: 0,
                  like_count: 2,
                  share_count: 0,
                  view_count: 5,
                },
              ],
            },
          },
        }),
      );

      const res = await service.getMediaAnalytics(
        testId('org'),
        testId('brand'),
        'v',
        testId('credential'),
      );

      expect(httpService.post).toHaveBeenCalledWith(
        expect.stringContaining('/video/query/'),
        { filters: { video_ids: ['v'] } },
        expect.objectContaining({
          params: {
            fields: 'id,like_count,comment_count,view_count,share_count',
          },
        }),
      );
      expect(httpService.get).not.toHaveBeenCalled();
      expect(res).toMatchObject({
        averageWatchTime: undefined,
        comments: 1,
        completionRate: undefined,
        downloads: undefined,
        engagementRate: 60,
        impressions: undefined,
        likes: 2,
        mediaType: 'video',
        reach: undefined,
        shares: undefined,
        views: 5,
      });
      expect(res).toMatchObject({
        learningMetrics: {
          collection: { version: 1, outcome: 'observed', reasonCode: null },
          metrics: {
            videoViews: {
              value: 5,
              availability: 'observed',
              source: 'view_count',
            },
            likes: { value: 2, availability: 'observed', source: 'like_count' },
            comments: {
              value: 1,
              availability: 'observed',
              source: 'comment_count',
            },
            shares: {
              value: 0,
              availability: 'observed',
              source: 'share_count',
            },
            averageWatchTimeSeconds: {
              availability: 'unavailable',
              source: 'average_watch_time',
            },
          },
        },
      });
    });
  });
});
