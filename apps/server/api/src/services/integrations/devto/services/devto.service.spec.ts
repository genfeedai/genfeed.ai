import { DevtoService } from '@api/services/integrations/devto/services/devto.service';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';

describe('DevtoService', () => {
  let service: DevtoService;
  let httpGetMock: ReturnType<typeof vi.fn>;
  let httpPostMock: ReturnType<typeof vi.fn>;
  let httpPutMock: ReturnType<typeof vi.fn>;

  const loggerMock = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  } as unknown as LoggerService;

  const mockUser = {
    id: 12_345,
    name: 'Dev Founder',
    profile_image: 'https://dev.to/avatar.png',
    username: 'devfounder',
  };

  const mockDevtoArticle = {
    canonical_url: null,
    description: 'A short summary',
    id: 999,
    published: true,
    published_at: '2026-07-05T00:00:00Z',
    slug: 'hello-devto-abc',
    tag_list: ['typescript'],
    title: 'Hello dev.to',
    url: 'https://dev.to/devfounder/hello-devto-abc',
  };

  beforeEach(async () => {
    httpGetMock = vi.fn();
    httpPostMock = vi.fn();
    httpPutMock = vi.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DevtoService,
        { provide: LoggerService, useValue: loggerMock },
        {
          provide: ConfigService,
          useValue: { get: vi.fn(() => undefined) },
        },
        {
          provide: HttpService,
          useValue: {
            get: httpGetMock,
            post: httpPostMock,
            put: httpPutMock,
          },
        },
      ],
    }).compile();

    service = module.get<DevtoService>(DevtoService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getCurrentUser', () => {
    it('should return the authenticated user with the api-key header', async () => {
      httpGetMock.mockReturnValue(of({ data: mockUser }));

      const result = await service.getCurrentUser('test-api-key');

      expect(result).toEqual(mockUser);
      expect(httpGetMock).toHaveBeenCalledWith(
        'https://dev.to/api/users/me',
        expect.objectContaining({
          headers: { 'api-key': 'test-api-key' },
        }),
      );
    });

    it('sends organization_id only when the publisher supplies one', async () => {
      httpPostMock.mockReturnValue(of({ data: mockDevtoArticle }));

      await service.createArticle('plain-api-key', {
        bodyMarkdown: 'Body',
        organizationId: 16610,
        published: false,
        tags: [],
        title: 'Hello dev.to',
      });
      await service.createArticle('plain-api-key', {
        bodyMarkdown: 'Body',
        published: false,
        tags: [],
        title: 'Hello dev.to',
      });

      const [, withOrg] = httpPostMock.mock.calls[0];
      const [, withoutOrg] = httpPostMock.mock.calls[1];
      expect(withOrg.article.organization_id).toBe(16610);
      expect(withoutOrg.article).not.toHaveProperty('organization_id');
    });

    it('sends main_image and ai_disclosure_level only when the publisher supplies them', async () => {
      httpPostMock.mockReturnValue(of({ data: mockDevtoArticle }));

      await service.createArticle('plain-api-key', {
        aiDisclosureLevel: 'some_ai',
        bodyMarkdown: 'Body',
        coverImageUrl: 'https://cdn.genfeed.ai/assets/articles/cover.png',
        published: false,
        tags: [],
        title: 'Hello dev.to',
      });
      await service.createArticle('plain-api-key', {
        bodyMarkdown: 'Body',
        published: false,
        tags: [],
        title: 'Hello dev.to',
      });

      const [, withBoth] = httpPostMock.mock.calls[0];
      const [, withNeither] = httpPostMock.mock.calls[1];
      expect(withBoth.article.main_image).toBe(
        'https://cdn.genfeed.ai/assets/articles/cover.png',
      );
      expect(withBoth.article.ai_disclosure_level).toBe('some_ai');
      expect(withNeither.article).not.toHaveProperty('main_image');
      expect(withNeither.article).not.toHaveProperty('ai_disclosure_level');
    });

    it('should throw when the request fails', async () => {
      httpGetMock.mockReturnValue(throwError(() => new Error('Unauthorized')));

      await expect(service.getCurrentUser('bad-key')).rejects.toThrow(
        'Unauthorized',
      );
      expect(loggerMock.error).toHaveBeenCalled();
    });

    it('logs a key dev.to refuses as a warning, not a fault', async () => {
      httpGetMock.mockReturnValue(
        throwError(() =>
          Object.assign(new Error('Unauthorized'), {
            isAxiosError: true,
            response: { status: 401 },
          }),
        ),
      );

      await expect(service.getCurrentUser('revoked-key')).rejects.toThrow(
        'Unauthorized',
      );
      expect(loggerMock.warn).toHaveBeenCalled();
      expect(loggerMock.error).not.toHaveBeenCalled();
    });
  });

  describe('createArticle', () => {
    it('posts Markdown with the api key and omits empty tags', async () => {
      httpPostMock.mockReturnValue(of({ data: mockDevtoArticle }));

      const result = await service.createArticle('plain-api-key', {
        bodyMarkdown: '## Intro\n\nHello',
        published: true,
        tags: [],
        title: 'Hello dev.to',
      });

      expect(result).toEqual(mockDevtoArticle);
      expect(httpPostMock).toHaveBeenCalledWith(
        'https://dev.to/api/articles',
        {
          article: {
            body_markdown: '## Intro\n\nHello',
            published: true,
            title: 'Hello dev.to',
          },
        },
        expect.objectContaining({
          headers: expect.objectContaining({
            'api-key': 'plain-api-key',
          }),
        }),
      );
    });

    it('creates a draft and forwards tags when the publisher supplies them', async () => {
      httpPostMock.mockReturnValue(
        of({ data: { ...mockDevtoArticle, published: false } }),
      );

      await service.createArticle('plain-api-key', {
        bodyMarkdown: 'Draft',
        published: false,
        tags: ['typescript'],
        title: 'Hello dev.to',
      });

      const [, payload] = httpPostMock.mock.calls[0];
      expect(payload.article.published).toBe(false);
      expect(payload.article.tags).toEqual(['typescript']);
      expect(payload.article).not.toHaveProperty('canonical_url');
    });

    it('sends canonical_url and series only when the publisher supplies them', async () => {
      httpPostMock.mockReturnValue(of({ data: mockDevtoArticle }));

      await service.createArticle('plain-api-key', {
        bodyMarkdown: 'Body',
        canonicalUrl: 'https://genfeed.ai/articles/hello',
        published: false,
        series: 'Genfeed, from brief to feed',
        tags: [],
        title: 'Hello dev.to',
      });

      const [, payload] = httpPostMock.mock.calls[0];
      expect(payload.article.canonical_url).toBe(
        'https://genfeed.ai/articles/hello',
      );
      expect(payload.article.series).toBe('Genfeed, from brief to feed');
    });

    it('should throw when the request fails', async () => {
      httpPostMock.mockReturnValue(throwError(() => new Error('dev.to down')));

      await expect(
        service.createArticle('plain-api-key', {
          bodyMarkdown: 'Hello',
          published: true,
          tags: [],
          title: 'Hello',
        }),
      ).rejects.toThrow('dev.to down');
      expect(loggerMock.error).toHaveBeenCalled();
    });
  });
  describe('listPublishVerificationPage', () => {
    const startedAt = new Date('2026-10-03T10:00:00Z');

    it('reads the published articles with the account key and a fixed page size', async () => {
      httpGetMock.mockReturnValue(
        of({
          data: [
            {
              created_at: '2026-10-03T10:00:03Z',
              id: 999,
              published_at: '2026-10-03T10:00:03Z',
              title: 'Hello dev.to',
              url: 'https://dev.to/devfounder/hello-devto-abc',
            },
          ],
        }),
      );

      const page = await service.listPublishVerificationPage(
        'api-key',
        false,
        startedAt,
        '2',
      );

      expect(page.items.map((item) => item.id)).toEqual(['999']);
      expect(httpGetMock).toHaveBeenCalledWith(
        'https://dev.to/api/articles/me/published',
        expect.objectContaining({
          headers: { 'api-key': 'api-key' },
          maxRedirects: 0,
          params: { page: 2, per_page: 30 },
        }),
      );
    });

    it('reads the drafts for a scheduler draft', async () => {
      httpGetMock.mockReturnValue(of({ data: [] }));

      await service.listPublishVerificationPage('api-key', true, startedAt);

      expect(httpGetMock).toHaveBeenCalledWith(
        'https://dev.to/api/articles/me/unpublished',
        expect.objectContaining({ params: { page: 1, per_page: 30 } }),
      );
    });

    it('refuses a cursor that is not a page number', async () => {
      await expect(
        service.listPublishVerificationPage('api-key', false, startedAt, 'x'),
      ).rejects.toThrow('Invalid Dev.to verification cursor');
      expect(httpGetMock).not.toHaveBeenCalled();
    });
  });

  describe('updateArticle', () => {
    it('puts only the supplied fields to the article with the api key', async () => {
      httpPutMock.mockReturnValue(of({ data: mockDevtoArticle }));

      const result = await service.updateArticle('plain-api-key', 999, {
        aiDisclosureLevel: 'some_ai',
        bodyMarkdown: '## Intro\n\nHello',
      });

      expect(result).toEqual(mockDevtoArticle);
      expect(httpPutMock).toHaveBeenCalledWith(
        'https://dev.to/api/articles/999',
        {
          article: {
            ai_disclosure_level: 'some_ai',
            body_markdown: '## Intro\n\nHello',
          },
        },
        expect.objectContaining({
          headers: expect.objectContaining({ 'api-key': 'plain-api-key' }),
        }),
      );
    });

    it('sends no title when none is supplied, so dev.to keeps it', async () => {
      httpPutMock.mockReturnValue(of({ data: mockDevtoArticle }));

      await service.updateArticle('plain-api-key', 999, {
        aiDisclosureLevel: 'no_ai',
      });

      const [, body] = httpPutMock.mock.calls[0];
      expect(body.article).toEqual({ ai_disclosure_level: 'no_ai' });
    });

    it('logs and rethrows when dev.to refuses the update', async () => {
      httpPutMock.mockReturnValue(throwError(() => new Error('Unauthorized')));

      await expect(
        service.updateArticle('bad-key', 999, { title: 'New' }),
      ).rejects.toThrow('Unauthorized');
      expect(loggerMock.error).toHaveBeenCalled();
    });
  });
});
