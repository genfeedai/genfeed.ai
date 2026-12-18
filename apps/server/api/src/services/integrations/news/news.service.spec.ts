import { NewsService } from '@api/services/integrations/news/news.service';
import { ConfigService } from '@libs/config/config.service';
import { HttpService } from '@nestjs/axios';
import { Test, type TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';

const API_URL = 'https://news.test/everything';

async function createService(apiKey: string | undefined, apiUrl = API_URL) {
  const httpService = {
    get: vi.fn().mockReturnValue(of({ data: { articles: [] } })),
  };
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      NewsService,
      {
        provide: ConfigService,
        useValue: {
          get: vi.fn((key: string) =>
            key === 'NEWS_API_KEY' ? apiKey : apiUrl,
          ),
        },
      },
      { provide: HttpService, useValue: httpService },
    ],
  }).compile();
  return { httpService, service: module.get(NewsService) };
}

describe('NewsService', () => {
  it('returns structured stories and skips the ones it cannot link', async () => {
    const { httpService, service } = await createService('key-1');
    httpService.get.mockReturnValueOnce(
      of({
        data: {
          articles: [
            {
              description: ' What changed ',
              publishedAt: '2026-12-01T10:00:00Z',
              source: { name: 'The Wire' },
              title: 'AI agents ship',
              url: 'https://wire.test/a',
              urlToImage: 'https://wire.test/a.png',
            },
            { title: 'No link' },
            { title: '[Removed]', url: 'https://removed.test' },
            null,
          ],
        },
      }),
    );

    await expect(service.searchNews('ai agents')).resolves.toEqual([
      {
        imageUrl: 'https://wire.test/a.png',
        publishedAt: '2026-12-01T10:00:00Z',
        sourceName: 'The Wire',
        summary: 'What changed',
        title: 'AI agents ship',
        url: 'https://wire.test/a',
      },
    ]);
  });

  it('sends the key as a header, never in the URL', async () => {
    const { httpService, service } = await createService('key-1');
    const from = new Date('2026-12-01T00:00:00Z');

    await service.searchNews('ai agents', { from, pageSize: 5 });

    expect(httpService.get).toHaveBeenCalledWith(API_URL, {
      headers: { 'X-Api-Key': 'key-1' },
      params: {
        from: '2026-12-01T00:00:00.000Z',
        pageSize: 5,
        q: 'ai agents',
        searchIn: 'title,description',
        sortBy: 'publishedAt',
      },
    });
  });

  it('uses the article endpoint when configured with the NewsAPI version root', async () => {
    const { httpService, service } = await createService(
      'key-1',
      'https://newsapi.org/v2',
    );
    await service.searchNews('crypto');
    expect(httpService.get.mock.calls[0]?.[0]).toBe(
      'https://newsapi.org/v2/everything',
    );
  });

  it.each(['   ', 'your_news_api_key', 'replace_your_news_api_key_here'])(
    'rejects unusable credentials (%s)',
    async (key) => {
      const { service, httpService } = await createService(key);
      expect(service.isConfigured).toBe(false);
      await expect(service.searchNews('crypto')).resolves.toEqual([]);
      expect(httpService.get).not.toHaveBeenCalled();
    },
  );

  it('asks the provider nothing without a key', async () => {
    const { httpService, service } = await createService(undefined);

    await expect(service.searchNews('ai agents')).resolves.toEqual([]);
    expect(service.isConfigured).toBe(false);
    expect(httpService.get).not.toHaveBeenCalled();
  });

  it('throws on a provider failure instead of reporting no news', async () => {
    const { httpService, service } = await createService('key-1');
    httpService.get.mockReturnValueOnce(
      throwError(() => new Error('rate limited')),
    );

    await expect(service.searchNews('ai agents')).rejects.toThrow(
      'rate limited',
    );
  });
});
