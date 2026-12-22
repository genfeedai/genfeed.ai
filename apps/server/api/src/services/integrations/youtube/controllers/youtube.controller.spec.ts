vi.mock('@api/helpers/utils/response/response.util', () => ({
  serializeSingle: vi.fn(
    (_req: unknown, _serializer: unknown, data: unknown) => data,
  ),
}));

vi.mock('@api/shared/utils/youtube-oauth/youtube-oauth.util', () => ({
  YoutubeOAuth2Util: {
    createClient: vi.fn(() => ({
      setCredentials: vi.fn(),
    })),
  },
}));

import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { SocialSourceHistoryImportService } from '@api/collections/social-sources/services/social-source-history-import.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { YoutubeController } from '@api/services/integrations/youtube/controllers/youtube.controller';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { YoutubeAuthorizedSignalsService } from '@api/services/integrations/youtube/services/youtube-authorized-signals.service';
import { YoutubeChannelMissingError } from '@api/services/integrations/youtube/utils/youtube-oauth-verify.util';
import { YoutubeOAuthVerifyErrorCode } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpException, HttpStatus } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

interface YoutubeControllerBrandsServiceMock {
  findOne: ReturnType<typeof vi.fn>;
}

interface YoutubeControllerCredentialsServiceMock {
  beginOAuthForBrand: ReturnType<typeof vi.fn>;
  findOne: ReturnType<typeof vi.fn>;
  resolveBrandAccount: ReturnType<typeof vi.fn>;
  claimPendingOAuthCredential: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
  updateExternalProfile: ReturnType<typeof vi.fn>;
}

interface YoutubeServiceMock {
  exchangeCodeForTokens: ReturnType<typeof vi.fn>;
  generateAuthUrl: ReturnType<typeof vi.fn>;
  getChannelDetails: ReturnType<typeof vi.fn>;
  getTrends: ReturnType<typeof vi.fn>;
  getVideoMetadata: ReturnType<typeof vi.fn>;
  listOwnedPlaylists: ReturnType<typeof vi.fn>;
}

interface YoutubeAuthorizedSignalsServiceMock {
  refresh: ReturnType<typeof vi.fn>;
}

describe('YoutubeController', () => {
  let controller: YoutubeController;
  let brandsService: YoutubeControllerBrandsServiceMock;
  let credentialsService: YoutubeControllerCredentialsServiceMock;
  let youtubeService: YoutubeServiceMock;
  let youtubeAuthorizedSignalsService: YoutubeAuthorizedSignalsServiceMock;
  const logger = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  function loggedText(): string {
    return JSON.stringify([
      logger.error.mock.calls,
      logger.log.mock.calls,
      logger.warn.mock.calls,
    ]);
  }

  const mockRequest = {} as unknown as Request;
  const brandId = 'test-object-id';
  const orgId = testId('org');
  const userId = testId('user');
  const credentialId = 'test-object-id';
  const mockUser = {
    brandId,
    id: 'authProvider_user_1',
    organizationId: orgId,
    userId,
  } as never;

  const mockBrand = {
    id: brandId,
    organizationId: orgId,
    userId,
  };

  beforeEach(async () => {
    brandsService = { findOne: vi.fn().mockResolvedValue(mockBrand) };
    credentialsService = {
      beginOAuthForBrand: vi.fn().mockResolvedValue({
        credential: { id: credentialId },
        state: 'opaque-oauth-state',
      }),
      findOne: vi
        .fn()
        .mockResolvedValue({ id: credentialId, refreshToken: 'rt_saved' }),
      resolveBrandAccount: vi
        .fn()
        .mockResolvedValue({ id: credentialId, organizationId: orgId }),
      claimPendingOAuthCredential: vi.fn().mockResolvedValue({
        brandId,
        id: credentialId,
        organizationId: orgId,
        userId,
      }),
      patch: vi
        .fn()
        .mockImplementation((_credentialId, data) =>
          Promise.resolve({ id: credentialId, ...data }),
        ),
      updateExternalProfile: vi
        .fn()
        .mockImplementation((_credentialId, _organizationId, data) =>
          Promise.resolve({
            externalAvatar: data.avatarUrl,
            externalHandle: data.handle,
            externalId: data.id,
            externalName: data.name,
            id: credentialId,
          }),
        ),
    };
    youtubeService = {
      exchangeCodeForTokens: vi.fn().mockResolvedValue({
        tokens: {
          access_token: 'yt_access',
          expiry_date: Date.now() + 3600000,
          refresh_token: 'yt_refresh',
          scope: 'youtube',
          token_type: 'Bearer',
        },
      }),
      generateAuthUrl: vi
        .fn()
        .mockReturnValue(
          'https://accounts.google.com/o/oauth2/v2/auth?scope=youtube',
        ),
      getChannelDetails: vi.fn().mockResolvedValue({
        customUrl: '@mychannel',
        id: 'UCxxxxxx',
        thumbnails: {
          high: { url: 'https://youtube.example/avatar.jpg' },
        },
        title: 'My Channel',
      }),
      getTrends: vi.fn().mockResolvedValue([{ title: 'trending video' }]),
      getVideoMetadata: vi.fn().mockResolvedValue({
        description: 'A video',
        title: 'Test Video',
        viewCount: '1000',
      }),
      listOwnedPlaylists: vi
        .fn()
        .mockResolvedValue([
          { id: 'PL1', itemCount: 3, privacyStatus: 'public', title: 'Demos' },
        ]),
    };
    youtubeAuthorizedSignalsService = {
      refresh: vi.fn().mockResolvedValue({ state: 'full' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [YoutubeController],
      providers: [
        {
          provide: ConfigService,
          useValue: { get: vi.fn().mockReturnValue('mock-value') },
        },
        {
          provide: LoggerService,
          useValue: logger,
        },
        { provide: BrandsService, useValue: brandsService },
        { provide: CredentialsService, useValue: credentialsService },
        { provide: YoutubeService, useValue: youtubeService },
        {
          provide: YoutubeAuthorizedSignalsService,
          useValue: youtubeAuthorizedSignalsService,
        },
        {
          provide: SocialSourceHistoryImportService,
          useValue: {
            scheduleForCredential: vi
              .fn()
              .mockResolvedValue({ sourceId: 'source-1', status: 'scheduled' }),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<YoutubeController>(YoutubeController);
    logger.error.mockClear();
    logger.log.mockClear();
    logger.warn.mockClear();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('connect', () => {
    const dto = { brandId: brandId.toString() };

    it('should return Google OAuth URL', async () => {
      const result = await controller.connect(mockRequest, mockUser, dto);
      expect(result).toEqual({
        url: expect.stringContaining('accounts.google.com'),
      });
    });

    it('should start OAuth through the canonical credential boundary', async () => {
      await controller.connect(mockRequest, mockUser, dto);
      expect(credentialsService.beginOAuthForBrand).toHaveBeenCalledWith(
        mockBrand,
        userId,
        'youtube',
        { isConnected: false },
        undefined,
      );
    });

    it('should throw FORBIDDEN when brand not found', async () => {
      brandsService.findOne.mockResolvedValueOnce(null);
      await expect(
        controller.connect(mockRequest, mockUser, dto),
      ).rejects.toThrow(HttpException);
    });

    it('should request only the minimum YouTube scopes in the auth URL', async () => {
      await controller.connect(mockRequest, mockUser, dto);
      expect(youtubeService.generateAuthUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: 'consent select_account',
          scope: [
            'https://www.googleapis.com/auth/youtube.force-ssl',
            'https://www.googleapis.com/auth/yt-analytics.readonly',
          ],
        }),
      );
    });
  });

  describe('verify', () => {
    const state = 'opaque-oauth-state';
    const dto = { code: 'google_auth_code', state };

    it('should exchange code and update credential', async () => {
      await controller.verify(mockRequest, mockUser, dto);
      expect(youtubeService.exchangeCodeForTokens).toHaveBeenCalledWith(
        'google_auth_code',
      );
      expect(credentialsService.patch).toHaveBeenCalledWith(
        credentialId,
        expect.objectContaining({
          accessToken: 'yt_access',
          accessTokenExpiry: expect.any(Date),
          isConnected: true,
          oauthState: 'verified:opaque-oauth-state',
          oauthToken: null,
          oauthTokenSecret: null,
          refreshToken: 'yt_refresh',
          grantedScopes: ['youtube'],
          grantedScopesCapturedAt: expect.any(Date),
        }),
      );
      expect(credentialsService.updateExternalProfile).toHaveBeenCalledWith(
        credentialId,
        orgId,
        expect.objectContaining({
          avatarUrl: 'https://youtube.example/avatar.jpg',
          handle: 'mychannel',
          id: 'UCxxxxxx',
          name: 'My Channel',
        }),
      );
    });

    it('never falls back to the channel title as a handle', async () => {
      // A channel without a custom URL (an "@handle") has no public handle
      // at all -- the title is a display name, not a handle, and must never
      // stand in for it.
      youtubeService.getChannelDetails.mockResolvedValue({
        id: 'UCxxxxxx',
        thumbnails: { high: { url: 'https://youtube.example/avatar.jpg' } },
        title: 'My Channel',
      });

      await controller.verify(mockRequest, mockUser, dto);

      expect(credentialsService.updateExternalProfile).toHaveBeenCalledWith(
        credentialId,
        orgId,
        expect.objectContaining({
          handle: undefined,
          name: 'My Channel',
        }),
      );
    });

    it('should throw BAD_REQUEST when code is missing', async () => {
      await expect(
        controller.verify(mockRequest, mockUser, { state }),
      ).rejects.toThrow(HttpException);
    });

    it('should throw BAD_REQUEST when state is missing', async () => {
      await expect(
        controller.verify(mockRequest, mockUser, { code: 'abc' }),
      ).rejects.toThrow(HttpException);
    });

    it('should throw NOT_FOUND when no pending credential found', async () => {
      credentialsService.claimPendingOAuthCredential.mockResolvedValueOnce(
        null,
      );
      await expect(
        controller.verify(mockRequest, mockUser, dto),
      ).rejects.toThrow(HttpException);
    });

    it('should throw INTERNAL_SERVER_ERROR when refresh token not saved', async () => {
      credentialsService.findOne.mockResolvedValueOnce({
        id: credentialId,
        refreshToken: null,
      });
      await expect(
        controller.verify(mockRequest, mockUser, dto),
      ).rejects.toThrow(HttpException);
    });

    it('should get channel details after credential save', async () => {
      await controller.verify(mockRequest, mockUser, dto);
      expect(youtubeService.getChannelDetails).toHaveBeenCalledWith(
        orgId.toString(),
        brandId.toString(),
        expect.objectContaining({ setCredentials: expect.any(Function) }),
      );
    });

    it('refreshes authorized warm-up signals after a successful connection', async () => {
      await controller.verify(mockRequest, mockUser, dto);
      expect(youtubeAuthorizedSignalsService.refresh).toHaveBeenCalledWith({
        accessToken: 'yt_access',
        credentialId,
        force: true,
        grantedScopes: 'youtube',
        organizationId: orgId,
      });
    });

    it('marks the credential disconnected and rejects when channel lookup fails', async () => {
      youtubeService.getChannelDetails.mockRejectedValueOnce(
        new Error(
          'API Error code=google_auth_code state=opaque-oauth-state access_token=yt_access refresh_token=yt_refresh',
        ),
      );

      const failure = await controller
        .verify(mockRequest, mockUser, dto)
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(HttpException);
      expect((failure as HttpException).getStatus()).toBe(
        HttpStatus.BAD_GATEWAY,
      );
      expect((failure as HttpException).getResponse()).toEqual(
        expect.objectContaining({
          code: YoutubeOAuthVerifyErrorCode.PROVIDER_FAILURE,
        }),
      );
      expect(credentialsService.patch).toHaveBeenCalledWith(credentialId, {
        isConnected: false,
      });
      const serialized = loggedText();
      expect(serialized).not.toContain('google_auth_code');
      expect(serialized).not.toContain('opaque-oauth-state');
      expect(serialized).not.toContain('yt_access');
      expect(serialized).not.toContain('yt_refresh');
      expect(serialized).toContain('provider_failure');
      expect(serialized).toContain('channel_lookup');
    });

    it.each([
      [
        'the account has no channel',
        () => Promise.reject(new YoutubeChannelMissingError()),
      ],
      ['the lookup returns nothing', () => Promise.resolve(undefined)],
    ])(
      'marks the credential disconnected and rejects when %s',
      async (_case, lookup) => {
        youtubeService.getChannelDetails.mockImplementationOnce(lookup);

        const failure = await controller
          .verify(mockRequest, mockUser, dto)
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(HttpException);
        expect((failure as HttpException).getStatus()).toBe(
          HttpStatus.BAD_REQUEST,
        );
        expect((failure as HttpException).getResponse()).toEqual(
          expect.objectContaining({
            code: YoutubeOAuthVerifyErrorCode.CHANNEL_MISSING,
            title: 'No YouTube channel found',
          }),
        );
        expect(credentialsService.patch).toHaveBeenCalledWith(credentialId, {
          isConnected: false,
        });
        expect(credentialsService.updateExternalProfile).not.toHaveBeenCalled();
        expect(loggedText()).toContain('channel_selection');
        expect(loggedText()).not.toContain('google_auth_code');
        expect(loggedText()).not.toContain('opaque-oauth-state');
      },
    );

    it('logs token exchange separately from a missing channel', async () => {
      youtubeService.exchangeCodeForTokens.mockRejectedValueOnce(
        new Error('invalid_grant code=google_auth_code'),
      );
      const request = {
        headers: { 'x-request-id': 'req-verify-1' },
      } as unknown as Request;

      const failure = await controller
        .verify(request, mockUser, dto)
        .catch((error: unknown) => error);

      expect((failure as HttpException).getResponse()).toEqual(
        expect.objectContaining({
          code: YoutubeOAuthVerifyErrorCode.TOKEN_EXCHANGE_FAILED,
        }),
      );
      expect(loggedText()).toContain('token_exchange');
      expect(loggedText()).toContain('req-verify-1');
      expect(loggedText()).not.toContain('channel_selection');
      expect(loggedText()).not.toContain('google_auth_code');
    });

    it('should reactivate previously deleted credential', async () => {
      await controller.verify(mockRequest, mockUser, dto);
      const patchCall = credentialsService.patch.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(patchCall[1].isDeleted).toBe(false);
    });
  });

  describe('refreshAuthorizedSignals', () => {
    it('returns the documented 404 when the credential is missing or cross-org', async () => {
      youtubeAuthorizedSignalsService.refresh.mockRejectedValueOnce(
        new NotFoundException('YouTube credential'),
      );

      await expect(
        controller.refreshAuthorizedSignals(
          mockRequest,
          mockUser,
          'missing-credential',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(credentialsService.findOne).not.toHaveBeenCalled();
    });

    it('refreshes and returns only the caller organization credential', async () => {
      credentialsService.findOne.mockResolvedValueOnce({
        id: credentialId,
        organizationId: orgId,
        platform: 'youtube',
      });

      const result = await controller.refreshAuthorizedSignals(
        mockRequest,
        mockUser,
        credentialId,
      );

      expect(youtubeAuthorizedSignalsService.refresh).toHaveBeenCalledWith({
        credentialId,
        organizationId: orgId,
      });
      expect(credentialsService.findOne).toHaveBeenCalledWith({
        id: credentialId,
        organizationId: orgId,
        platform: 'youtube',
      });
      expect(result).toEqual(
        expect.objectContaining({
          id: credentialId,
          organizationId: orgId,
        }),
      );
    });
  });

  describe('playlists', () => {
    const playlistRequest = {
      context: {},
      query: { brandId },
    } as unknown as Request;

    it('lists the playlists of the channel resolved inside the caller organization', async () => {
      const result = await controller.playlists(
        mockUser,
        playlistRequest,
        brandId,
        credentialId,
      );

      expect(credentialsService.resolveBrandAccount).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId,
          credentialId,
          organizationId: orgId,
          platform: 'youtube',
        }),
      );
      expect(youtubeService.listOwnedPlaylists).toHaveBeenCalledWith(
        orgId,
        brandId,
        credentialId,
      );
      expect(result).toEqual({
        data: [
          { id: 'PL1', itemCount: 3, privacyStatus: 'public', title: 'Demos' },
        ],
      });
    });

    it('answers not found without calling YouTube when the organization has no such channel', async () => {
      credentialsService.resolveBrandAccount.mockResolvedValueOnce(null);

      await expect(
        controller.playlists(mockUser, playlistRequest, brandId, credentialId),
      ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
      expect(youtubeService.listOwnedPlaylists).not.toHaveBeenCalled();
    });

    it('says reconnect when YouTube refuses the read, instead of an empty list', async () => {
      youtubeService.listOwnedPlaylists.mockRejectedValueOnce({
        response: { status: 403 },
      });

      await expect(
        controller.playlists(mockUser, playlistRequest, brandId, credentialId),
      ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    });

    it('answers a gateway error when YouTube fails for another reason', async () => {
      youtubeService.listOwnedPlaylists.mockRejectedValueOnce(
        new Error('socket hang up'),
      );

      await expect(
        controller.playlists(mockUser, playlistRequest, brandId, credentialId),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_GATEWAY });
    });
  });

  describe('getTrends', () => {
    it('should return YouTube trends', async () => {
      const result = await controller.getTrends();
      expect(result).toEqual([{ title: 'trending video' }]);
    });

    it('should throw INTERNAL_SERVER_ERROR on failure', async () => {
      youtubeService.getTrends.mockRejectedValueOnce(
        new Error('Quota exceeded'),
      );
      await expect(controller.getTrends()).rejects.toThrow(HttpException);
    });
  });

  describe('getVideoMetadata', () => {
    it('should return video metadata with success true', async () => {
      const result = await controller.getVideoMetadata('abc123');
      expect(result).toEqual({
        data: expect.objectContaining({ title: 'Test Video' }),
        success: true,
      });
    });

    it('should return success false when no metadata found', async () => {
      youtubeService.getVideoMetadata.mockResolvedValueOnce(null);
      const result = await controller.getVideoMetadata('invalid');
      expect(result).toEqual({ data: null, success: false });
    });
  });

  describe.each(OUTSIDE_CALLERS)('for %s', (_name, caller) => {
    it.each([
      [
        'connect',
        () => controller.connect(mockRequest, mockUser, { brandId } as never),
      ],
      [
        'verify',
        () =>
          controller.verify(mockRequest, mockUser, {
            code: 'code',
            state: 'state',
          } as never),
      ],
      [
        'refreshAuthorizedSignals',
        () =>
          controller.refreshAuthorizedSignals(
            mockRequest,
            mockUser,
            credentialId,
          ),
      ],
      ['playlists', () => controller.playlists(mockUser, mockRequest, brandId)],
      ['getTrends', () => controller.getTrends()],
      ['getVideoMetadata', () => controller.getVideoMetadata('video-1')],
    ] as ReadonlyArray<readonly [string, () => Promise<unknown>]>)(
      'refuses %s before anything is read or stored',
      async (_route, call) => {
        await expect(runWithActionOrigin(caller, call)).rejects.toBeInstanceOf(
          YoutubeAppOnlyException,
        );
        for (const service of [
          youtubeService,
          credentialsService,
          youtubeAuthorizedSignalsService,
        ])
          for (const method of Object.values(service))
            expect(method).not.toHaveBeenCalled();
      },
    );
  });
});
