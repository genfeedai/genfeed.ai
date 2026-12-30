import { UPLOAD_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import type { Mock } from 'vitest';

vi.mock('@libs/security/destination-guard', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@libs/security/destination-guard')>();
  return { ...actual, safeFetch: vi.fn() };
});

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((val: string) => val) },
}));

const mockAuthClientInstance = {
  exchangeAuthCodeForAccessToken: vi.fn(),
  exchangeRefreshTokenForAccessToken: vi.fn(),
  generateMemberAuthorizationUrl: vi
    .fn()
    .mockReturnValue(
      'https://www.linkedin.com/oauth/v2/authorization?client_id=test-client-id&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Foauth%2Flinkedin&scope=openid%20profile%20email%20w_member_social&state=',
    ),
};

vi.mock('linkedin-api-client', () => ({
  AuthClient: vi.fn(function AuthClientMock() {
    return mockAuthClientInstance;
  }),
}));

import {
  type ConditionalCredentialWriter,
  SERVER_TOKENS,
  type ServerCredentialStore,
} from '@api/server.dependencies';
import {
  LinkedInService,
  resolveLinkedInVisibility,
} from '@api/services/integrations/linkedin/services/linkedin.service';
import {
  LINKEDIN_DM_NOT_IMPLEMENTED_REASON,
  LINKEDIN_DM_UNAVAILABLE_REASON,
} from '@api/services/integrations/linkedin/services/linkedin-inbox.constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { safeFetch } from '@libs/security/destination-guard';
import { HttpService } from '@nestjs/axios';
import { HttpException, HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';

describe('LinkedInService', () => {
  let service: LinkedInService;

  const mockCredentialsService = {
    findAll: vi.fn(),
    findBrandAccounts: vi.fn(),
    findConnectedAccounts: vi.fn(),
    findOne: vi.fn(),
    mergeWarmupSignals: vi.fn(),
    patch: vi.fn(),
    patchIfUnchanged: vi.fn().mockResolvedValue(true),
    // Multi-account resolution routes through `resolveBrandAccount`; the double
    // answers with whatever `findOne` is primed to return so the existing
    // single-account cases keep describing one connected account.
    resolveBrandAccount: vi.fn(),
  } satisfies ServerCredentialStore & ConditionalCredentialWriter;
  mockCredentialsService.resolveBrandAccount.mockImplementation(
    (options: { credentialId?: string | null }) =>
      (mockCredentialsService.findOne as Mock)(options),
  );

  const mockHttpService = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
  };

  const mockLoggerService = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const mockTrendResolver = {
    resolve: vi.fn(),
  };

  const mockConfig: Record<string, string> = {
    LINKEDIN_CLIENT_ID: 'test-client-id',
    LINKEDIN_CLIENT_SECRET: 'test-client-secret',
    LINKEDIN_REDIRECT_URI: 'http://localhost:3000/oauth/linkedin',
  };

  const mockConfigService = {
    ingredientsEndpoint: 'http://media.internal:9000/ingredients',
    get: vi.fn((key: string) => mockConfig[key]),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(safeFetch).mockReset();
    mockConfig.LINKEDIN_CLIENT_ID = 'test-client-id';
    mockConfig.LINKEDIN_CLIENT_SECRET = 'test-client-secret';
    mockConfig.LINKEDIN_REDIRECT_URI = 'http://localhost:3000/oauth/linkedin';

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LinkedInService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        { provide: LoggerService, useValue: mockLoggerService },
        {
          provide: SERVER_TOKENS.credentials,
          useValue: mockCredentialsService,
        },
        { provide: HttpService, useValue: mockHttpService },
        {
          provide: SERVER_TOKENS.linkedInTrends,
          useValue: mockTrendResolver,
        },
      ],
    }).compile();

    service = module.get<LinkedInService>(LinkedInService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('media source transfers', () => {
    const operations = ['image', 'video', 'comment'] as const;
    const sourceUrl = 'https://public.example/media?signature=valid';
    const uploadUrl = 'https://www.linkedin.com/dms-uploads/fixture';
    const assetId = 'urn:li:digitalmediaAsset:fixture';

    beforeEach(() => {
      vi.spyOn(service, 'refreshToken').mockResolvedValue({
        id: 'credential',
        accessToken: 'access-token',
      });
      vi.spyOn(service, 'getUserProfile').mockResolvedValue({
        id: 'member',
        firstName: 'Test',
        lastName: 'Member',
        email: 'test@example.com',
      });
      mockHttpService.post.mockImplementation((endpoint: string) =>
        of({
          data: endpoint.includes('registerUpload')
            ? {
                value: {
                  asset: assetId,
                  uploadMechanism: {
                    'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest':
                      { uploadUrl },
                  },
                },
              }
            : { id: 'published' },
        }),
      );
      mockHttpService.put.mockReturnValue(of({ data: {} }));
      vi.mocked(safeFetch).mockImplementation(
        async () => new Response(new Uint8Array([1, 2])),
      );
    });

    afterEach(() => {
      mockHttpService.get.mockReset();
      mockHttpService.post.mockReset();
      mockHttpService.put.mockReset();
    });

    function publish(
      operation: (typeof operations)[number],
      mediaUrl = sourceUrl,
      source: 'external' | 'publisher' = 'external',
    ) {
      return operation === 'comment'
        ? service.postComment(
            'org',
            'brand',
            'urn:li:share:parent',
            'caption',
            'credential',
            { imageUrl: mediaUrl },
            source,
          )
        : operation === 'image'
          ? service.uploadImage(
              'org',
              'brand',
              mediaUrl,
              'caption',
              {},
              'credential',
              source,
            )
          : service.uploadVideo(
              'org',
              'brand',
              mediaUrl,
              'caption',
              {},
              'credential',
              source,
            );
    }

    it.each(operations)(
      'guards %s media before preserving its Buffer upload and published result',
      async (operation) => {
        await expect(publish(operation)).resolves.toEqual(
          operation === 'comment'
            ? { commentId: 'published' }
            : { id: 'published' },
        );
        expect(safeFetch).toHaveBeenCalledWith(
          sourceUrl,
          { signal: expect.any(AbortSignal) },
          { allowedSchemes: ['http:', 'https:'] },
        );
        expect(mockHttpService.put).toHaveBeenCalledWith(
          uploadUrl,
          Buffer.from([1, 2]),
          {
            headers: {
              Authorization: 'Bearer access-token',
              'Content-Type': 'application/octet-stream',
            },
            timeout: UPLOAD_HTTP_TIMEOUT_MS,
          },
        );
        expect(mockHttpService.post.mock.invocationCallOrder[0]).toBeLessThan(
          vi.mocked(safeFetch).mock.invocationCallOrder[0],
        );
        expect(vi.mocked(safeFetch).mock.invocationCallOrder[0]).toBeLessThan(
          mockHttpService.put.mock.invocationCallOrder[0],
        );
        const publishBody = mockHttpService.post.mock.calls[1]?.[1];
        expect(JSON.stringify(publishBody)).toContain(assetId);
      },
    );

    it.each(operations)(
      'rejects an oversized %s source before byte upload or share/comment creation',
      async (operation) => {
        vi.mocked(safeFetch).mockResolvedValue(
          new Response(new Uint8Array([1]), {
            headers: {
              'content-length': String(
                (operation === 'video' ? 500 : 10) * 1024 * 1024 + 1,
              ),
            },
          }),
        );
        await expect(publish(operation)).rejects.toThrow(/size limit/);
        expect(mockHttpService.put).not.toHaveBeenCalled();
        expect(mockHttpService.post).toHaveBeenCalledTimes(1);
      },
    );

    it.each(operations)(
      'passes explicit publisher provenance only for the exact configured %s source',
      async (operation) => {
        const mediaUrl =
          'http://media.internal:9000/ingredients/images/key?signature=valid';
        await publish(operation, mediaUrl, 'publisher');
        expect(safeFetch).toHaveBeenCalledWith(
          mediaUrl,
          { signal: expect.any(AbortSignal) },
          {
            allowedSchemes: ['http:', 'https:'],
            allowedOrigins: ['http://media.internal:9000'],
            allowPrivateNetwork: true,
          },
        );
      },
    );

    it.each(['image', 'video'] as const)(
      'does not derive private %s trust from channel settings',
      async (operation) => {
        const mediaUrl = 'http://media.internal:9000/ingredients/media';
        const settings = { visibility: 'PUBLIC', mediaSource: 'publisher' };
        if (operation === 'image') {
          await service.uploadImage(
            'org',
            'brand',
            mediaUrl,
            'caption',
            settings,
            'credential',
          );
        } else {
          await service.uploadVideo(
            'org',
            'brand',
            mediaUrl,
            'caption',
            settings,
            'credential',
          );
        }
        expect(safeFetch).toHaveBeenCalledWith(
          mediaUrl,
          { signal: expect.any(AbortSignal) },
          { allowedSchemes: ['http:', 'https:'] },
        );
      },
    );

    it('does not derive private comment trust from extra input options', async () => {
      const options = {
        imageUrl: 'http://media.internal:9000/ingredients/image',
        mediaSource: 'publisher',
      };
      await service.postComment(
        'org',
        'brand',
        'urn:li:share:parent',
        'caption',
        'credential',
        options,
      );
      expect(safeFetch).toHaveBeenCalledWith(
        options.imageUrl,
        { signal: expect.any(AbortSignal) },
        { allowedSchemes: ['http:', 'https:'] },
      );
    });

    it('ends a stalled source at the transfer deadline without uploading or publishing', async () => {
      vi.useFakeTimers();
      vi.mocked(safeFetch).mockReturnValue(new Promise(() => {}));
      const result = publish('video').catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(await result).toMatchObject({
        message: 'LinkedIn media download timed out',
      });
      expect(mockHttpService.put).not.toHaveBeenCalled();
      expect(mockHttpService.post).toHaveBeenCalledTimes(1);
    });
  });

  describe('uploadImages (multi-image post)', () => {
    const imageUrls = [
      'https://public.example/slide-1.png?signature=valid',
      'https://public.example/slide-2.png?signature=valid',
      'https://public.example/slide-3.png?signature=valid',
    ];
    let uploadCounter = 0;

    beforeEach(() => {
      uploadCounter = 0;
      vi.spyOn(service, 'refreshToken').mockResolvedValue({
        id: 'credential',
        accessToken: 'access-token',
      });
      vi.spyOn(service, 'getUserProfile').mockResolvedValue({
        id: 'member',
        firstName: 'Test',
        lastName: 'Member',
        email: 'test@example.com',
      });
      mockHttpService.post.mockImplementation((endpoint: string) => {
        if (endpoint.includes('/images?action=initializeUpload')) {
          uploadCounter += 1;
          return of({
            data: {
              value: {
                image: `urn:li:image:${uploadCounter}`,
                uploadUrl: `https://www.linkedin.com/dms-uploads/${uploadCounter}`,
              },
            },
          });
        }
        return of({ data: '', headers: { 'x-restli-id': 'urn:li:share:77' } });
      });
      mockHttpService.put.mockReturnValue(of({ data: {} }));
      vi.mocked(safeFetch).mockImplementation(
        async () => new Response(new Uint8Array([1, 2])),
      );
    });

    afterEach(() => {
      mockHttpService.post.mockReset();
      mockHttpService.put.mockReset();
    });

    it('posts the images in slide order and returns the post URN from the header', async () => {
      const result = await service.uploadImages(
        'org',
        'brand',
        imageUrls,
        'Three slides',
        { visibility: 'CONNECTIONS' },
        'credential',
      );

      expect(result).toEqual({ id: 'urn:li:share:77' });
      const [postEndpoint, postBody, postConfig] =
        mockHttpService.post.mock.calls.at(-1) ?? [];
      expect(postEndpoint).toBe('https://api.linkedin.com/rest/posts');
      expect(postBody).toMatchObject({
        author: 'urn:li:person:member',
        commentary: 'Three slides',
        content: {
          multiImage: {
            images: [
              { id: 'urn:li:image:1' },
              { id: 'urn:li:image:2' },
              { id: 'urn:li:image:3' },
            ],
          },
        },
        lifecycleState: 'PUBLISHED',
        visibility: 'CONNECTIONS',
      });
      expect(postConfig.headers).toMatchObject({
        'Linkedin-Version': '202610',
        'X-Restli-Protocol-Version': '2.0.0',
      });
    });

    it.each([
      ['Slide 1 (of 3) #tips', 'Slide 1 \\(of 3\\) #tips'],
      ['Save_this | a*b ~c', 'Save\\_this \\| a\\*b \\~c'],
      ['[link] {x} <y>', '\\[link\\] \\{x\\} \\<y\\>'],
    ])(
      'escapes reserved characters in the caption %s',
      async (caption, expected) => {
        await service.uploadImages(
          'org',
          'brand',
          imageUrls,
          caption,
          { visibility: 'CONNECTIONS' },
          'credential',
        );

        const [, postBody] = mockHttpService.post.mock.calls.at(-1) ?? [];
        expect(postBody.commentary).toBe(expected);
      },
    );

    it.each([[1], [21]])(
      'refuses %i image(s) before any upload',
      async (count) => {
        await expect(
          service.uploadImages(
            'org',
            'brand',
            Array.from(
              { length: count },
              (_, index) => `${imageUrls[0]}${index}`,
            ),
            'caption',
            {},
            'credential',
          ),
        ).rejects.toThrow(/2 to 20 images/);
        expect(mockHttpService.post).not.toHaveBeenCalled();
      },
    );

    it('publishes nothing when an image upload fails', async () => {
      mockHttpService.put.mockReturnValueOnce(of({ data: {} }));
      mockHttpService.put.mockReturnValueOnce(
        throwError(() => new Error('upload failed')),
      );

      await expect(
        service.uploadImages('org', 'brand', imageUrls, 'caption', {}, 'cred'),
      ).rejects.toThrow('upload failed');
      expect(mockHttpService.post).not.toHaveBeenCalledWith(
        'https://api.linkedin.com/rest/posts',
        expect.anything(),
        expect.anything(),
      );
    });
  });

  describe('uploadDocument (PDF document post)', () => {
    const documentUrl = 'https://public.example/deck.pdf?signature=valid';
    const pdfBytes = new TextEncoder().encode('%PDF-1.7\n%fixture');

    beforeEach(() => {
      vi.spyOn(service, 'refreshToken').mockResolvedValue({
        id: 'credential',
        accessToken: 'access-token',
      });
      vi.spyOn(service, 'getUserProfile').mockResolvedValue({
        id: 'member',
        firstName: 'Test',
        lastName: 'Member',
        email: 'test@example.com',
      });
      mockHttpService.post.mockImplementation((endpoint: string) => {
        if (endpoint.includes('/documents?action=initializeUpload')) {
          return of({
            data: {
              value: {
                document: 'urn:li:document:D1',
                uploadUrl: 'https://www.linkedin.com/dms-uploads/doc-1',
              },
            },
          });
        }
        return of({ data: '', headers: { 'x-restli-id': 'urn:li:share:88' } });
      });
      mockHttpService.put.mockReturnValue(of({ data: {} }));
      vi.mocked(safeFetch).mockImplementation(
        async () => new Response(pdfBytes),
      );
    });

    afterEach(() => {
      mockHttpService.post.mockReset();
      mockHttpService.put.mockReset();
    });

    it('registers the document, uploads it and posts it as content.media', async () => {
      const result = await service.uploadDocument(
        'org',
        'brand',
        {
          caption: 'The playbook (v2)',
          title: 'Launch playbook',
          url: documentUrl,
        },
        { visibility: 'CONNECTIONS' },
        'credential',
      );

      expect(result).toEqual({ id: 'urn:li:share:88' });
      const [initEndpoint, initBody] = mockHttpService.post.mock.calls[0] ?? [];
      expect(initEndpoint).toBe(
        'https://api.linkedin.com/rest/documents?action=initializeUpload',
      );
      expect(initBody).toEqual({
        initializeUploadRequest: { owner: 'urn:li:person:member' },
      });
      expect(mockHttpService.put).toHaveBeenCalledWith(
        'https://www.linkedin.com/dms-uploads/doc-1',
        expect.any(Buffer),
        expect.anything(),
      );
      const [postEndpoint, postBody, postConfig] =
        mockHttpService.post.mock.calls.at(-1) ?? [];
      expect(postEndpoint).toBe('https://api.linkedin.com/rest/posts');
      expect(postBody).toMatchObject({
        author: 'urn:li:person:member',
        commentary: 'The playbook \\(v2\\)',
        content: {
          media: { id: 'urn:li:document:D1', title: 'Launch playbook' },
        },
        lifecycleState: 'PUBLISHED',
        visibility: 'CONNECTIONS',
      });
      expect(postConfig.headers).toMatchObject({
        'Linkedin-Version': '202610',
      });
    });

    it('falls back to a generic title when the post has none', async () => {
      await service.uploadDocument(
        'org',
        'brand',
        { caption: 'caption', title: '   ', url: documentUrl },
        {},
        'credential',
      );

      const [, postBody] = mockHttpService.post.mock.calls.at(-1) ?? [];
      expect(postBody.content.media.title).toBe('Document');
    });

    it('refuses a file that is not a PDF before registering anything', async () => {
      vi.mocked(safeFetch).mockImplementation(
        async () => new Response(new Uint8Array([137, 80, 78, 71])),
      );

      await expect(
        service.uploadDocument(
          'org',
          'brand',
          { caption: 'caption', title: 'Title', url: documentUrl },
          {},
          'credential',
        ),
      ).rejects.toThrow(/PDF file/);
      expect(mockHttpService.post).not.toHaveBeenCalled();
      expect(mockHttpService.put).not.toHaveBeenCalled();
    });

    it('publishes nothing when the document upload fails', async () => {
      mockHttpService.put.mockReturnValueOnce(
        throwError(() => new Error('upload failed')),
      );

      await expect(
        service.uploadDocument(
          'org',
          'brand',
          { caption: 'caption', title: 'Title', url: documentUrl },
          {},
          'credential',
        ),
      ).rejects.toThrow('upload failed');
      expect(mockHttpService.post).not.toHaveBeenCalledWith(
        'https://api.linkedin.com/rest/posts',
        expect.anything(),
        expect.anything(),
      );
    });
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('resolveLinkedInVisibility', () => {
    it('maps the connections choice to LinkedIn vocabulary', () => {
      expect(resolveLinkedInVisibility({ visibility: 'CONNECTIONS' })).toBe(
        'CONNECTIONS',
      );
    });

    it('defaults to public when the setting is unset', () => {
      // Every share was public before the setting existed, so an unset value
      // has to keep publishing the way it always did.
      expect(resolveLinkedInVisibility({})).toBe('PUBLIC');
    });

    it('falls back to public for a value LinkedIn does not accept', () => {
      expect(resolveLinkedInVisibility({ visibility: 'FRIENDS' })).toBe(
        'PUBLIC',
      );
    });
  });

  describe('generateAuthUrl', () => {
    it('should generate a valid OAuth URL with state', async () => {
      const state = 'opaque-oauth-state';
      const url = await service.generateAuthUrl(state);

      expect(url).toContain('https://www.linkedin.com/oauth/v2/authorization');
      expect(url).toContain('client_id=test-client-id');
      expect(url).toContain('redirect_uri=');
      expect(url).toContain('scope=');
      expect(url).toContain('state=');
    });

    it('should call authClient.generateMemberAuthorizationUrl with correct scopes', async () => {
      await service.generateAuthUrl('some-state');

      expect(
        mockAuthClientInstance.generateMemberAuthorizationUrl,
      ).toHaveBeenCalledWith(
        ['openid', 'profile', 'email', 'w_member_social'],
        'some-state',
      );
    });

    it('adds the member post analytics scope only on request', async () => {
      await service.generateAuthUrl('some-state', {
        isMemberAnalyticsRequested: true,
      });

      expect(
        mockAuthClientInstance.generateMemberAuthorizationUrl,
      ).toHaveBeenCalledWith(
        [
          'openid',
          'profile',
          'email',
          'w_member_social',
          'r_member_postAnalytics',
        ],
        'some-state',
      );
    });

    it('throws 503 when LinkedIn app credentials are missing', async () => {
      delete mockConfig.LINKEDIN_CLIENT_ID;

      try {
        await service.generateAuthUrl('some-state');
      } catch (error) {
        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getStatus()).toBe(
          HttpStatus.SERVICE_UNAVAILABLE,
        );
        expect(
          mockAuthClientInstance.generateMemberAuthorizationUrl,
        ).not.toHaveBeenCalled();
        return;
      }

      expect.fail('expected missing LinkedIn config to throw');
    });
  });

  describe('exchangeAuthCodeForAccessToken', () => {
    it('should exchange code for access token successfully', async () => {
      mockAuthClientInstance.exchangeAuthCodeForAccessToken.mockResolvedValue({
        access_token: 'linkedin-access-token',
        expires_in: 5184000,
      });

      const result = await service.exchangeAuthCodeForAccessToken('auth-code');

      expect(result).toEqual({
        accessToken: 'linkedin-access-token',
        expiresIn: 5184000,
      });
    });

    it('forwards granted scopes from the token response', async () => {
      mockAuthClientInstance.exchangeAuthCodeForAccessToken.mockResolvedValue({
        access_token: 'linkedin-access-token',
        expires_in: 5184000,
        scope: 'openid profile w_member_social',
      });

      const result = await service.exchangeAuthCodeForAccessToken('auth-code');

      expect(result.scope).toBe('openid profile w_member_social');
    });

    it('should throw when auth code exchange fails', async () => {
      mockAuthClientInstance.exchangeAuthCodeForAccessToken.mockRejectedValue(
        new Error('Invalid authorization code'),
      );

      await expect(
        service.exchangeAuthCodeForAccessToken('bad-code'),
      ).rejects.toThrow('Invalid authorization code');
      expect(mockLoggerService.error).toHaveBeenCalled();
    });

    it('logs a safe classification instead of the authorization code or provider payload', async () => {
      mockAuthClientInstance.exchangeAuthCodeForAccessToken.mockRejectedValue({
        response: {
          data: {
            error: 'invalid_grant',
            error_description: 'Authorization code expired',
          },
          status: 400,
        },
      });

      await expect(
        service.exchangeAuthCodeForAccessToken(
          'super-secret-authorization-code',
        ),
      ).rejects.toBeDefined();

      expect(mockLoggerService.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          code: 'invalid_grant',
          kind: 'provider_client',
          status: 400,
        }),
      );
      expect(JSON.stringify(mockLoggerService.error.mock.calls)).not.toContain(
        'super-secret-authorization-code',
      );
      expect(JSON.stringify(mockLoggerService.error.mock.calls)).not.toContain(
        'Authorization code expired',
      );
    });
  });

  describe('getUserProfile', () => {
    it('should fetch and map user profile correctly', async () => {
      mockHttpService.get.mockReturnValue(
        of({
          data: {
            email: 'john@example.com',
            family_name: 'Doe',
            given_name: 'John',
            sub: 'linkedin-user-123',
          },
        }),
      );

      const result = await service.getUserProfile('access-token');

      expect(result).toEqual({
        email: 'john@example.com',
        firstName: 'John',
        id: 'linkedin-user-123',
        lastName: 'Doe',
      });
      expect(mockHttpService.get).toHaveBeenCalledWith(
        'https://api.linkedin.com/v2/userinfo',
        expect.objectContaining({
          headers: { Authorization: 'Bearer access-token' },
          timeout: 30000,
        }),
      );
    });

    it('should throw when profile fetch fails', async () => {
      mockHttpService.get.mockReturnValue(
        throwError(() => new Error('Unauthorized')),
      );

      await expect(service.getUserProfile('bad-token')).rejects.toThrow(
        'Unauthorized',
      );
    });
  });

  describe('refreshToken', () => {
    const orgId = 'test-object-id';
    const brandId = 'test-object-id';

    it('should refresh token and update credential', async () => {
      const credId = 'test-object-id';
      mockCredentialsService.findOne.mockResolvedValue({
        id: credId,
        refreshToken: 'encrypted-refresh-token',
      });
      mockAuthClientInstance.exchangeRefreshTokenForAccessToken.mockResolvedValue(
        {
          access_token: 'new-access-token',
          expires_in: 5184000,
          refresh_token: 'new-refresh-token',
        },
      );
      mockCredentialsService.patch.mockResolvedValue({
        id: credId,
        accessToken: 'new-access-token',
        isConnected: true,
      });

      await service.refreshToken(orgId, brandId);

      expect(mockCredentialsService.patch).toHaveBeenCalledWith(
        credId,
        expect.objectContaining({
          accessToken: 'new-access-token',
          isConnected: true,
        }),
      );
    });

    it('refreshes the account named by credentialId', async () => {
      // A brand may hold several LinkedIn accounts; token repair addresses the
      // named one instead of whichever happens to be the brand default.
      mockCredentialsService.findOne.mockResolvedValue({
        id: 'credential-2',
        refreshToken: 'encrypted-refresh-token',
      });
      mockAuthClientInstance.exchangeRefreshTokenForAccessToken.mockResolvedValue(
        {
          access_token: 'new-access-token',
          expires_in: 5184000,
          refresh_token: 'new-refresh-token',
        },
      );
      mockCredentialsService.patch.mockResolvedValue({ id: 'credential-2' });

      await service.refreshToken(orgId, brandId, 'credential-2');

      expect(mockCredentialsService.resolveBrandAccount).toHaveBeenCalledWith({
        brandId,
        credentialId: 'credential-2',
        isDisconnectedIncluded: true,
        organizationId: orgId,
        platform: 'linkedin',
      });
    });

    it('should throw when credential not found', async () => {
      mockCredentialsService.findOne.mockResolvedValue(null);

      await expect(service.refreshToken(orgId, brandId)).rejects.toThrow(
        'LinkedIn credential not found',
      );
    });

    it('should return existing credentials when no refresh token', async () => {
      const cred = {
        id: 'test-object-id',
        accessToken: 'existing-token',
        refreshToken: null,
      };
      mockCredentialsService.findOne.mockResolvedValue(cred);

      const result = await service.refreshToken(orgId, brandId);
      expect(result).toEqual(cred);
    });

    it('should mark credential as disconnected on refresh failure', async () => {
      const credId = 'test-object-id';
      mockCredentialsService.findOne.mockResolvedValue({
        id: credId,
        refreshToken: 'encrypted-token',
      });
      mockAuthClientInstance.exchangeRefreshTokenForAccessToken.mockRejectedValue(
        Object.assign(new Error('Refresh failed'), {
          response: { data: { error: 'invalid_request' }, status: 400 },
        }),
      );

      vi.useFakeTimers();
      try {
        const refresh = expect(
          service.refreshToken(orgId, brandId),
        ).rejects.toThrow('Refresh failed');
        await vi.runAllTimersAsync();
        await refresh;
      } finally {
        vi.useRealTimers();
      }
      expect(mockCredentialsService.patchIfUnchanged).toHaveBeenCalledWith(
        credId,
        orgId,
        expect.any(Date),
        { isConnected: false },
      );
    });

    it.each([
      ['a 503', { response: { data: {}, status: 503 } }],
      ['a rate limit', { response: { data: {}, status: 429 } }],
      ['a refused connection', { code: 'ECONNREFUSED' }],
    ])('keeps the account connected on %s', async (_name, failure) => {
      mockCredentialsService.findOne.mockResolvedValue({
        id: 'test-object-id',
        refreshToken: 'encrypted-token',
      });
      mockAuthClientInstance.exchangeRefreshTokenForAccessToken.mockRejectedValue(
        Object.assign(new Error('Refresh failed'), failure),
      );

      await expect(service.refreshToken(orgId, brandId)).rejects.toThrow(
        'Refresh failed',
      );
      expect(mockCredentialsService.patch).not.toHaveBeenCalled();
      expect(mockCredentialsService.patchIfUnchanged).not.toHaveBeenCalled();
    });

    it('keeps the account connected when a concurrent refresh stored a new token', async () => {
      const credId = 'test-object-id';
      mockCredentialsService.findOne
        .mockResolvedValueOnce({
          accessToken: 'old-access',
          id: credId,
          refreshToken: 'encrypted-token',
        })
        .mockResolvedValue({
          accessToken: 'fresh-access',
          id: credId,
          isConnected: true,
          refreshToken: 'fresh-token',
        });
      mockAuthClientInstance.exchangeRefreshTokenForAccessToken.mockRejectedValue(
        Object.assign(new Error('Refresh failed'), {
          response: { data: { error: 'invalid_request' }, status: 400 },
        }),
      );

      const result = await service.refreshToken(orgId, brandId);

      expect(result).toMatchObject({ accessToken: 'fresh-access', id: credId });
      expect(mockCredentialsService.patchIfUnchanged).not.toHaveBeenCalled();
      expect(mockCredentialsService.patch).not.toHaveBeenCalled();
    });
  });

  describe('createTextPost', () => {
    it('publishes text posts through the shared integration HTTP client transport', async () => {
      mockCredentialsService.findOne.mockResolvedValue({
        id: 'credential-id',
        accessToken: 'encrypted-access-token',
        refreshToken: null,
      });
      mockHttpService.get.mockReturnValue(
        of({
          data: {
            email: 'john@example.com',
            family_name: 'Doe',
            given_name: 'John',
            sub: 'linkedin-user-123',
          },
          status: 200,
        }),
      );
      mockHttpService.post.mockReturnValue(
        of({
          data: {
            id: 'urn:li:activity:123',
          },
          status: 200,
        }),
      );

      const result = await service.createTextPost(
        'org-id',
        'brand-id',
        'Hello from Genfeed',
      );

      expect(result).toEqual({ id: 'urn:li:activity:123' });
      expect(mockHttpService.post).toHaveBeenCalledWith(
        'https://api.linkedin.com/v2/ugcPosts',
        JSON.stringify({
          author: 'urn:li:person:linkedin-user-123',
          lifecycleState: 'PUBLISHED',
          specificContent: {
            'com.linkedin.ugc.ShareContent': {
              shareCommentary: {
                text: 'Hello from Genfeed',
              },
              shareMediaCategory: 'NONE',
            },
          },
          visibility: {
            'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC',
          },
        }),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer encrypted-access-token',
            'content-type': 'application/json',
          }),
          timeout: 30000,
        }),
      );
    });
  });

  describe('createTextPost with a link', () => {
    const pageUrl = 'https://www.youtube.com/watch?v=abc123XYZ_-';
    const pageHtml = `<html><head>
      <meta property="og:title" content="Jorge recap">
      <meta property="og:description" content="What shipped this week">
      <meta property="og:image" content="https://i.ytimg.com/vi/abc123XYZ_-/maxresdefault.jpg">
    </head><body></body></html>`;

    const respondToFetch = (html: string, imageStatus = 200) => {
      vi.mocked(safeFetch).mockImplementation(async (input) =>
        String(input).includes('ytimg.com')
          ? new Response(new Uint8Array([1, 2, 3]), { status: imageStatus })
          : new Response(html, { headers: { 'content-type': 'text/html' } }),
      );
    };

    beforeEach(() => {
      vi.spyOn(service, 'refreshToken').mockResolvedValue({
        accessToken: 'access-token',
        id: 'credential',
      });
      vi.spyOn(service, 'getUserProfile').mockResolvedValue({
        email: 'test@example.com',
        firstName: 'Test',
        id: 'member',
        lastName: 'Member',
      });
      mockHttpService.post.mockImplementation((endpoint: string) =>
        endpoint.includes('/images?action=initializeUpload')
          ? of({
              data: {
                value: {
                  image: 'urn:li:image:thumb',
                  uploadUrl: 'https://www.linkedin.com/dms-uploads/1',
                },
              },
            })
          : of({ data: '', headers: { 'x-restli-id': 'urn:li:share:42' } }),
      );
      mockHttpService.put.mockReturnValue(of({ data: {} }));
    });

    afterEach(() => {
      mockHttpService.post.mockReset();
      mockHttpService.put.mockReset();
    });

    it('sends an article card with the page title, description and uploaded thumbnail', async () => {
      respondToFetch(pageHtml);

      const result = await service.createTextPost(
        'org',
        'brand',
        `Weekly recap ${pageUrl}`,
        {},
        'credential',
      );

      expect(result).toEqual({ id: 'urn:li:share:42' });
      const [endpoint, body] = mockHttpService.post.mock.calls.at(-1) ?? [];
      expect(endpoint).toBe('https://api.linkedin.com/rest/posts');
      expect(body).toMatchObject({
        author: 'urn:li:person:member',
        content: {
          article: {
            description: 'What shipped this week',
            source: pageUrl,
            thumbnail: 'urn:li:image:thumb',
            title: 'Jorge recap',
          },
        },
        lifecycleState: 'PUBLISHED',
      });
      expect(mockHttpService.put).toHaveBeenCalledTimes(1);
    });

    it('still posts the card, without a picture, when the thumbnail cannot be fetched', async () => {
      respondToFetch(pageHtml, 404);

      await service.createTextPost('org', 'brand', `Recap ${pageUrl}`, {}, 'c');

      const [, body] = mockHttpService.post.mock.calls.at(-1) ?? [];
      expect(body.content.article).toEqual({
        description: 'What shipped this week',
        source: pageUrl,
        title: 'Jorge recap',
      });
    });

    it('posts the card without a picture when the page names no image', async () => {
      respondToFetch(
        '<head><meta property="og:title" content="Jorge recap"></head>',
      );

      await service.createTextPost('org', 'brand', `Recap ${pageUrl}`, {}, 'c');

      expect(mockHttpService.put).not.toHaveBeenCalled();
      const [, body] = mockHttpService.post.mock.calls.at(-1) ?? [];
      expect(body.content.article).toEqual({
        source: pageUrl,
        title: 'Jorge recap',
      });
    });

    it('posts the text alone when the linked page cannot be read', async () => {
      vi.mocked(safeFetch).mockRejectedValue(new Error('blocked'));
      mockHttpService.post.mockReset();
      mockHttpService.get.mockReturnValue(of({ data: {}, status: 200 }));
      const requestSpy = vi
        .spyOn(
          (
            service as unknown as {
              integrationHttpClient: { request: () => unknown };
            }
          ).integrationHttpClient,
          'request',
        )
        .mockResolvedValue({ id: 'urn:li:activity:9' });

      const result = await service.createTextPost(
        'org',
        'brand',
        `Recap ${pageUrl}`,
        {},
        'c',
      );

      expect(result).toEqual({ id: 'urn:li:activity:9' });
      expect(mockHttpService.post).not.toHaveBeenCalled();
      expect(requestSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('getTrends', () => {
    it('delegates public trend resolution through the server port', async () => {
      const resolvedTrends = [
        {
          growthRate: 20,
          mentions: 1,
          metadata: { source: 'public-scrape' },
          topic: '#ai',
        },
      ];
      mockTrendResolver.resolve.mockResolvedValue(resolvedTrends);

      await expect(service.getTrends('org-123', 'brand-456')).resolves.toEqual(
        resolvedTrends,
      );
      expect(mockTrendResolver.resolve).toHaveBeenCalledWith(
        'org-123',
        'brand-456',
      );
    });
  });

  describe('listPostComments', () => {
    it('maps a recorded socialActions comments payload and keeps the start cursor', async () => {
      vi.spyOn(service, 'refreshToken').mockResolvedValue({
        accessToken: 'linkedin-access-token',
        id: 'cred-1',
      });
      mockHttpService.get.mockReturnValue(
        of({
          data: {
            elements: [
              {
                $URN: 'urn:li:comment:(urn:li:activity:123,456)',
                actor: 'urn:li:person:abc',
                created: { time: Date.parse('2026-08-01T10:00:00.000Z') },
                id: 'urn:li:comment:(urn:li:activity:123,456)',
                message: { text: 'Congrats on the launch' },
              },
              {
                actor: 'urn:li:person:def',
                created: { time: Date.parse('2026-08-01T10:01:00.000Z') },
                id: 'urn:li:comment:(urn:li:activity:123,789)',
                message: { text: 'When is the waitlist open?' },
                parentComment: 'urn:li:comment:(urn:li:activity:123,456)',
              },
              {
                id: 'urn:li:comment:(urn:li:activity:123,000)',
                message: {},
              },
            ],
          },
        }),
      );

      const result = await service.listPostComments(
        'org-123',
        'brand-456',
        'urn:li:share:123',
        { limit: 50, start: 0 },
      );

      expect(mockHttpService.get).toHaveBeenCalledWith(
        'https://api.linkedin.com/v2/socialActions/urn%3Ali%3Ashare%3A123/comments',
        expect.objectContaining({
          params: { count: 50, start: 0 },
          timeout: 30000,
        }),
      );
      expect(result.nextStart).toBeUndefined();
      expect(result.comments).toEqual([
        {
          authorExternalId: 'urn:li:person:abc',
          commentId: 'urn:li:comment:(urn:li:activity:123,456)',
          createdAt: new Date('2026-08-01T10:00:00.000Z'),
          replyToUrn: 'urn:li:comment:(urn:li:activity:123,456)',
          text: 'Congrats on the launch',
          threadId: 'urn:li:comment:(urn:li:activity:123,456)',
        },
        {
          authorExternalId: 'urn:li:person:def',
          commentId: 'urn:li:comment:(urn:li:activity:123,789)',
          createdAt: new Date('2026-08-01T10:01:00.000Z'),
          replyToUrn: 'urn:li:comment:(urn:li:activity:123,456)',
          text: 'When is the waitlist open?',
          threadId: 'urn:li:comment:(urn:li:activity:123,456)',
        },
      ]);
    });
  });

  it('counts comments without text when it says where the next page starts', async () => {
    vi.spyOn(service, 'refreshToken').mockResolvedValue({
      accessToken: 'linkedin-access-token',
      id: 'cred-1',
    });
    mockHttpService.get.mockReturnValue(
      of({
        data: {
          elements: [
            { id: '1', message: { text: 'first' } },
            { id: '2', message: {} },
          ],
        },
      }),
    );

    const page = await service.listPostComments(
      'org-123',
      'brand-456',
      'urn:li:share:123',
      { limit: 2, start: 4 },
    );

    expect(page.comments).toHaveLength(1);
    expect(page.nextStart).toBe(6);
  });

  it.each([
    ['goes on after a short page while the total reaches further', 9, 6],
    ['ends at a short page the total does not reach past', 5, undefined],
  ])('%s', async (_case, total, nextStart) => {
    vi.spyOn(service, 'refreshToken').mockResolvedValue({
      accessToken: 'linkedin-access-token',
      id: 'cred-1',
    });
    mockHttpService.get.mockReturnValue(
      of({
        data: {
          elements: [{ id: '1', message: { text: 'first' } }],
          paging: { total },
        },
      }),
    );

    const page = await service.listPostComments(
      'org-123',
      'brand-456',
      'urn:li:share:123',
      { limit: 2, start: 4 },
    );

    expect(page).toMatchObject({ total });
    expect(page.nextStart).toBe(nextStart);
  });

  describe('comment reply targets', () => {
    it('builds the full comment URN from a numeric id and its activity', async () => {
      vi.spyOn(service, 'refreshToken').mockResolvedValue({
        accessToken: 'linkedin-access-token',
        id: 'cred-1',
      });
      mockHttpService.get.mockReturnValue(
        of({
          data: {
            elements: [
              {
                actor: 'urn:li:person:abc',
                id: '6789',
                message: { text: 'GTM' },
                object: 'urn:li:activity:123',
              },
              {
                actor: 'urn:li:person:def',
                id: '6790',
                message: { text: 'GTM too' },
              },
            ],
          },
        }),
      );

      const result = await service.listPostComments(
        'org-123',
        'brand-456',
        'urn:li:share:123',
        { limit: 50, start: 0 },
        'cred-1',
      );

      expect(result.comments.map((comment) => comment.replyToUrn)).toEqual([
        'urn:li:comment:(urn:li:activity:123,6789)',
        undefined,
      ]);
    });
  });

  describe('replyToComment', () => {
    it('posts a nested comment under the comment as the connected member', async () => {
      vi.spyOn(service, 'refreshToken').mockResolvedValue({
        accessToken: 'linkedin-access-token',
        id: 'cred-1',
      });
      vi.spyOn(service, 'getUserProfile').mockResolvedValue({
        id: 'member',
      } as never);
      mockHttpService.post.mockReturnValue(
        of({
          data: {
            commentUrn: 'urn:li:comment:(urn:li:activity:123,7000)',
            id: '7000',
          },
        }),
      );

      const result = await service.replyToComment(
        'org-123',
        'brand-456',
        'urn:li:comment:(urn:li:activity:123,6789)',
        'Here is the guide',
        'cred-1',
      );

      expect(service.refreshToken).toHaveBeenCalledWith(
        'org-123',
        'brand-456',
        'cred-1',
      );
      expect(mockHttpService.post).toHaveBeenCalledWith(
        'https://api.linkedin.com/v2/socialActions/urn%3Ali%3Acomment%3A(urn%3Ali%3Aactivity%3A123%2C6789)/comments',
        {
          actor: 'urn:li:person:member',
          message: { text: 'Here is the guide' },
          object: 'urn:li:activity:123',
          parentComment: 'urn:li:comment:(urn:li:activity:123,6789)',
        },
        expect.objectContaining({ timeout: 30000 }),
      );
      expect(result).toEqual({
        commentId: 'urn:li:comment:(urn:li:activity:123,7000)',
      });
    });

    it('fails when LinkedIn returns no id for the reply', async () => {
      vi.spyOn(service, 'refreshToken').mockResolvedValue({
        accessToken: 'linkedin-access-token',
        id: 'cred-1',
      });
      vi.spyOn(service, 'getUserProfile').mockResolvedValue({
        id: 'member',
      } as never);
      mockHttpService.post.mockReturnValue(of({ data: {} }));

      await expect(
        service.replyToComment(
          'org-123',
          'brand-456',
          'urn:li:comment:(urn:li:activity:123,6789)',
          'Hi',
        ),
      ).rejects.toThrow('LinkedIn did not return the posted reply id');
    });

    it('refuses a target that is not a comment URN before calling LinkedIn', async () => {
      await expect(
        service.replyToComment('org-123', 'brand-456', '6789', 'Hi'),
      ).rejects.toThrow('Not a LinkedIn comment URN: 6789');
      expect(mockHttpService.post).not.toHaveBeenCalled();
    });
  });

  describe('listDirectMessages', () => {
    it('does not call LinkedIn when the connected grant has no mailbox scope', async () => {
      mockCredentialsService.findOne.mockResolvedValue({
        grantedScopes: ['openid', 'profile', 'email', 'w_member_social'],
        id: 'cred-1',
      });

      const result = await service.listDirectMessages('org-123', 'brand-456');

      expect(result).toEqual({
        isPermitted: false,
        reason: LINKEDIN_DM_UNAVAILABLE_REASON,
        threads: [],
      });
      expect(mockHttpService.get).not.toHaveBeenCalled();
    });

    it('reports mailbox ingestion as unavailable when the grant includes a mailbox scope', async () => {
      mockCredentialsService.findOne.mockResolvedValue({
        grantedScopes: ['openid', 'profile', 'email', 'r_member_mailbox'],
        id: 'cred-1',
      });

      const result = await service.listDirectMessages('org-123', 'brand-456');

      expect(result).toEqual({
        isImplemented: false,
        isPermitted: true,
        reason: LINKEDIN_DM_NOT_IMPLEMENTED_REASON,
        threads: [],
      });
      expect(mockHttpService.get).not.toHaveBeenCalled();
    });
  });
});
