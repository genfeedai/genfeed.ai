vi.mock('@api/shared/utils/webhook-validator/webhook-validator.util', () => ({
  createSafeWebhookHttpsAgent: vi.fn(async () => ({ destroy: vi.fn() })),
}));

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((v: string) => `dec:${v}`) },
}));

import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { createSafeWebhookHttpsAgent } from '@api/shared/utils/webhook-validator/webhook-validator.util';
import { axiosResponse } from '@api-test/helpers/axios-response';
import { CredentialPlatform } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Test, type TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GhostService } from './ghost.service';

describe('GhostService', () => {
  let service: GhostService;
  let httpService: {
    get: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
    put: ReturnType<typeof vi.fn>;
  };
  let credentialsService: {
    findOne: ReturnType<typeof vi.fn>;
    resolveBrandAccount: ReturnType<typeof vi.fn>;
  };
  let loggerService: {
    debug: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };

  const orgId = 'test-object-id';
  const brandId = 'test-object-id';

  beforeEach(async () => {
    httpService = { get: vi.fn(), post: vi.fn(), put: vi.fn() };
    credentialsService = {
      findOne: vi.fn(),
      // Multi-account resolution routes through `resolveBrandAccount`; the double
      // answers with whatever `findOne` is primed to return so the existing
      // single-account cases keep describing one connected account.
      resolveBrandAccount: vi.fn((options: { credentialId?: string | null }) =>
        (credentialsService.findOne as vi.Mock)(options),
      ),
    };
    loggerService = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GhostService,
        { provide: HttpService, useValue: httpService },
        { provide: CredentialsService, useValue: credentialsService },
        { provide: LoggerService, useValue: loggerService },
      ],
    }).compile();

    service = module.get<GhostService>(GhostService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('generateToken', () => {
    it('should generate a JWT from a valid API key', () => {
      const token = service.generateToken('abc123:deaddeaddeaddeaddeaddead');

      expect(token.split('.')).toHaveLength(3);
    });

    it('should throw for invalid API key format (no colon)', () => {
      expect(() => service.generateToken('invalid-key')).toThrow(
        'Invalid Ghost Admin API key format',
      );
    });

    it('should throw for API key with empty id', () => {
      expect(() => service.generateToken(':secret')).toThrow(
        'Invalid Ghost Admin API key format',
      );
    });

    it('should throw for API key with empty secret', () => {
      expect(() => service.generateToken('id:')).toThrow(
        'Invalid Ghost Admin API key format',
      );
    });
  });

  describe('updatePost', () => {
    const ghostUrl = 'https://myblog.ghost.io';
    const apiKey = 'keyid:keysecret0123456789abcdef';

    it('reads the post, then sends its updated_at back with the new title and HTML', async () => {
      httpService.get.mockReturnValue(
        of(
          axiosResponse({
            posts: [{ id: 'p1', updated_at: '2026-12-01T10:00:00.000Z' }],
          }),
        ),
      );
      httpService.put.mockReturnValue(
        of(axiosResponse({ posts: [{ id: 'p1' }] })),
      );

      await service.updatePost(ghostUrl, apiKey, 'p1', {
        html: '<p>New</p>',
        title: 'New title',
      });

      expect(httpService.get.mock.calls[0][0]).toBe(
        'https://myblog.ghost.io/ghost/api/admin/posts/p1/',
      );
      const [url, body, config] = httpService.put.mock.calls[0];
      expect(url).toBe('https://myblog.ghost.io/ghost/api/admin/posts/p1/');
      expect(body).toEqual({
        posts: [
          {
            html: '<p>New</p>',
            title: 'New title',
            updated_at: '2026-12-01T10:00:00.000Z',
          },
        ],
      });
      expect(config.params).toEqual({ source: 'html' });
    });

    it('throws without writing when the post cannot be read', async () => {
      httpService.get.mockReturnValue(of(axiosResponse({ posts: [] })));

      await expect(
        service.updatePost(ghostUrl, apiKey, 'p1', {
          html: '<p>New</p>',
          title: 'T',
        }),
      ).rejects.toThrow('Ghost returned no post to edit');
      expect(httpService.put).not.toHaveBeenCalled();
    });

    it('throws when Ghost refuses the edit, such as on an updated_at collision', async () => {
      httpService.get.mockReturnValue(
        of(axiosResponse({ posts: [{ id: 'p1', updated_at: 'x' }] })),
      );
      httpService.put.mockReturnValue(
        throwError(() => new Error('Request failed with status code 409')),
      );

      await expect(
        service.updatePost(ghostUrl, apiKey, 'p1', {
          html: '<p>New</p>',
          title: 'T',
        }),
      ).rejects.toThrow('409');
    });
  });

  describe('createPost', () => {
    const ghostUrl = 'https://myblog.ghost.io';
    const apiKey = 'keyid:keysecret0123456789abcdef';

    it('should create a post and return the first post from the response', async () => {
      const mockPost = {
        id: 'ghost-post-1',
        url: 'https://myblog.ghost.io/post-1',
      };
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [mockPost] })),
      );

      const result = await service.createPost(
        ghostUrl,
        apiKey,
        'Test Title',
        '<p>Content</p>',
      );

      expect(result).toEqual(mockPost);
    });

    it('should default to draft status', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [{ id: '1' }] })),
      );

      await service.createPost(ghostUrl, apiKey, 'Title', '<p>Body</p>');

      const body = httpService.post.mock.calls[0][1] as {
        posts: Array<{ status: string }>;
      };
      expect(body.posts[0].status).toBe('draft');
    });

    it('should use published status when specified', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [{ id: '1' }] })),
      );

      await service.createPost(
        ghostUrl,
        apiKey,
        'Title',
        '<p>Body</p>',
        'published',
      );

      const body = httpService.post.mock.calls[0][1] as {
        posts: Array<{ status: string }>;
      };
      expect(body.posts[0].status).toBe('published');
    });

    it('should include feature image when provided', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [{ id: '1' }] })),
      );

      await service.createPost(
        ghostUrl,
        apiKey,
        'Title',
        '<p>Body</p>',
        'draft',
        'https://example.com/image.jpg',
      );

      const body = httpService.post.mock.calls[0][1] as {
        posts: Array<{ feature_image: string }>;
      };
      expect(body.posts[0].feature_image).toBe('https://example.com/image.jpg');
    });

    it('should include tags when provided', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [{ id: '1' }] })),
      );

      await service.createPost(
        ghostUrl,
        apiKey,
        'Title',
        '<p>Body</p>',
        'draft',
        undefined,
        ['news', 'tech'],
      );

      const body = httpService.post.mock.calls[0][1] as {
        posts: Array<{ tags: Array<{ name: string }> }>;
      };
      expect(body.posts[0].tags).toEqual([{ name: 'news' }, { name: 'tech' }]);
    });

    it('should set Authorization header with Ghost token', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [{ id: '1' }] })),
      );

      await service.createPost(ghostUrl, apiKey, 'Title', '<p>Body</p>');

      const headers = (
        httpService.post.mock.calls[0][2] as { headers: Record<string, string> }
      ).headers;
      expect(headers.Authorization).toMatch(/^Ghost [^.]+\.[^.]+\.[^.]+$/);
    });

    it('should call the correct API URL', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [{ id: '1' }] })),
      );

      await service.createPost(ghostUrl, apiKey, 'Title', '<p>Body</p>');

      expect(httpService.post).toHaveBeenCalledWith(
        'https://myblog.ghost.io/ghost/api/admin/posts/',
        expect.any(Object),
        expect.any(Object),
      );
    });

    it('should name HTML as the content source', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [{ id: '1' }] })),
      );

      await service.createPost(ghostUrl, apiKey, 'Title', '<p>Body</p>');

      expect(httpService.post).toHaveBeenCalledWith(
        'https://myblog.ghost.io/ghost/api/admin/posts/',
        expect.any(Object),
        expect.objectContaining({ params: { source: 'html' } }),
      );
    });

    it('should log and rethrow on HTTP error', async () => {
      httpService.post.mockReturnValue(throwError(() => new Error('502')));

      await expect(
        service.createPost(ghostUrl, apiKey, 'Title', '<p>Body</p>'),
      ).rejects.toThrow('502');
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('should normalize URL without protocol', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [{ id: '1' }] })),
      );

      await service.createPost(
        'myblog.ghost.io',
        apiKey,
        'Title',
        '<p>Body</p>',
      );

      expect(httpService.post).toHaveBeenCalledWith(
        'https://myblog.ghost.io/ghost/api/admin/posts/',
        expect.any(Object),
        expect.any(Object),
      );
    });

    it('should strip trailing slashes from URL', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [{ id: '1' }] })),
      );

      await service.createPost(
        'https://myblog.ghost.io///',
        apiKey,
        'Title',
        '<p>Body</p>',
      );

      expect(httpService.post).toHaveBeenCalledWith(
        'https://myblog.ghost.io/ghost/api/admin/posts/',
        expect.any(Object),
        expect.any(Object),
      );
    });

    it('should handle a long trailing-slash run without backtracking', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse({ posts: [{ id: '1' }] })),
      );

      await service.createPost(
        `https://myblog.ghost.io${'/'.repeat(50_000)}`,
        apiKey,
        'Title',
        '<p>Body</p>',
      );

      expect(httpService.post).toHaveBeenCalledWith(
        'https://myblog.ghost.io/ghost/api/admin/posts/',
        expect.any(Object),
        expect.any(Object),
      );
    });
  });

  describe('destination guard', () => {
    const apiKey = 'keyid:keysecret0123456789abcdef';

    it('pins requests to the checked address and refuses redirects', async () => {
      httpService.get.mockReturnValue(
        of(axiosResponse({ site: { title: 'Blog' } })),
      );

      await service.getSiteInfo('https://myblog.ghost.io', apiKey);

      expect(createSafeWebhookHttpsAgent).toHaveBeenCalledWith(
        'https://myblog.ghost.io/ghost/api/admin/site/',
      );
      expect(httpService.get).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          httpsAgent: expect.anything(),
          maxRedirects: 0,
        }),
      );
    });

    it('sends nothing when the destination is rejected', async () => {
      vi.mocked(createSafeWebhookHttpsAgent)
        .mockRejectedValueOnce(new Error('blocked'))
        .mockRejectedValueOnce(new Error('blocked'));

      await expect(
        service.createPost('http://169.254.169.254', apiKey, 'T', '<p>x</p>'),
      ).rejects.toThrow('blocked');
      await expect(
        service.getSiteInfo('http://169.254.169.254', apiKey),
      ).rejects.toThrow('blocked');
      expect(httpService.get).not.toHaveBeenCalled();
      expect(httpService.post).not.toHaveBeenCalled();
    });
  });

  describe('getSiteInfo', () => {
    it('should return site info from the API', async () => {
      const mockSite = { title: 'My Blog', url: 'https://myblog.ghost.io' };
      httpService.get.mockReturnValue(of(axiosResponse({ site: mockSite })));

      const result = await service.getSiteInfo(
        'https://myblog.ghost.io',
        'keyid:keysecret0123456789abcdef',
      );

      expect(result).toEqual(mockSite);
    });

    it('should call the correct site API URL', async () => {
      httpService.get.mockReturnValue(
        of(axiosResponse({ site: { title: 'Blog' } })),
      );

      await service.getSiteInfo(
        'https://myblog.ghost.io',
        'keyid:keysecret0123456789abcdef',
      );

      expect(httpService.get).toHaveBeenCalledWith(
        'https://myblog.ghost.io/ghost/api/admin/site/',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: expect.stringMatching(/^Ghost [^.]+\.[^.]+\.[^.]+$/),
          }),
        }),
      );
    });

    it.each([
      [
        'HTTPS://myblog.ghost.io',
        'HTTPS://myblog.ghost.io/ghost/api/admin/site/',
      ],
      ['myblog.ghost.io', 'https://myblog.ghost.io/ghost/api/admin/site/'],
    ])('reads %s at %s', async (ghostUrl, endpoint) => {
      httpService.get.mockReturnValue(
        of(axiosResponse({ site: { title: 'Blog' } })),
      );

      await service.getSiteInfo(ghostUrl, 'keyid:keysecret0123456789abcdef');

      expect(httpService.get.mock.calls[0]?.[0]).toBe(endpoint);
    });

    it('returns no site when the address answers with a page instead', async () => {
      httpService.get.mockReturnValue(of(axiosResponse('<html></html>')));

      const result = await service.getSiteInfo(
        'https://myblog.com',
        'keyid:keysecret0123456789abcdef',
      );

      expect(result).toBeUndefined();
    });

    it('should log and rethrow on error', async () => {
      httpService.get.mockReturnValue(throwError(() => new Error('Not found')));

      await expect(
        service.getSiteInfo(
          'https://myblog.ghost.io',
          'keyid:keysecret0123456789abcdef',
        ),
      ).rejects.toThrow('Not found');
      expect(loggerService.error).toHaveBeenCalled();
    });
  });

  describe('getCredentialApiKey', () => {
    it('should return decrypted API key and ghostUrl from credential', async () => {
      credentialsService.findOne.mockResolvedValue({
        accessToken: 'encrypted-token',
        externalId: 'https://myblog.ghost.io',
      });

      const result = await service.getCredentialApiKey(orgId, brandId);

      expect(result).toEqual({
        apiKey: 'dec:encrypted-token',
        ghostUrl: 'https://myblog.ghost.io',
      });
      expect(EncryptionUtil.decrypt).toHaveBeenCalledWith('encrypted-token');
    });

    it('should query credentials with organization scope and isDeleted filter', async () => {
      credentialsService.findOne.mockResolvedValue(null);

      await service.getCredentialApiKey(orgId, brandId);

      expect(credentialsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId,
          organizationId: orgId,
          platform: CredentialPlatform.GHOST,
        }),
      );
    });

    it('should return null when no credential is found', async () => {
      credentialsService.findOne.mockResolvedValue(null);

      const result = await service.getCredentialApiKey(orgId, brandId);

      expect(result).toBeNull();
    });

    it('should return null when credential has no accessToken', async () => {
      credentialsService.findOne.mockResolvedValue({
        accessToken: '',
        externalId: 'https://myblog.ghost.io',
      });

      const result = await service.getCredentialApiKey(orgId, brandId);

      expect(result).toBeNull();
    });

    it('should return null when credential has no externalId', async () => {
      credentialsService.findOne.mockResolvedValue({
        accessToken: 'encrypted-token',
        externalId: '',
      });

      const result = await service.getCredentialApiKey(orgId, brandId);

      expect(result).toBeNull();
    });

    it('should log and rethrow on error', async () => {
      credentialsService.findOne.mockRejectedValue(new Error('DB error'));

      await expect(service.getCredentialApiKey(orgId, brandId)).rejects.toThrow(
        'DB error',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });
  });
});
