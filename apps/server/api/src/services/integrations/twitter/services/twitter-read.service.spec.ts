import { createMockLogger } from '@libs/logger/logger.mock';
import type { TwitterApi } from 'twitter-api-v2';
import { TwitterReadService } from './twitter-read.service';
import { TwitterResponseMapper } from './twitter-response.mapper';

interface EchoedRequest {
  params: Record<string, unknown>;
  path?: string;
  query?: string;
}

const logger = createMockLogger();

/**
 * A fake X client that answers every request with the request itself, and a
 * mapper that passes the response through. The service result then shows
 * exactly what was sent to X.
 */
function createEchoService(): TwitterReadService {
  const client = {
    v2: {
      get: async (path: string, params: Record<string, unknown>) => ({
        data: { params, path },
      }),
      search: async (query: string, params: Record<string, unknown>) => ({
        data: { params, query },
      }),
    },
  };
  const mapper = {
    mapSearchResults: (response: { data: EchoedRequest }) => [response.data],
    mapUser: (response: { data: EchoedRequest }) => response.data,
    mapUsers: (response: { data: EchoedRequest }) => [response.data],
  };

  return new TwitterReadService(
    logger,
    mapper as unknown as TwitterResponseMapper,
    () => client as unknown as TwitterApi,
  );
}

describe('TwitterReadService', () => {
  it('caps follower lists at 100 users and asks X for public metrics', async () => {
    const service = createEchoService();

    await expect(
      service.getUsers('users/user-1/followers', 250),
    ).resolves.toEqual([
      {
        params: { max_results: 100, 'user.fields': 'public_metrics' },
        path: 'users/user-1/followers',
      },
    ]);
  });

  it('sends since_id to recent search so callers can read only new tweets', async () => {
    const service = createEchoService();

    const [request] = (await service.searchRecentTweets('@creator', {
      maxResults: 25,
      sinceId: '1850000000000000000',
      sortOrder: 'recency',
    })) as unknown as EchoedRequest[];

    expect(request.query).toBe('@creator');
    expect(request.params).toMatchObject({
      max_results: 25,
      since_id: '1850000000000000000',
      sort_order: 'recency',
    });
  });

  it('leaves since_id out of recent search when the caller gives none', async () => {
    const service = createEchoService();

    const [request] = (await service.searchRecentTweets('ai video', {
      maxResults: 10,
    })) as unknown as EchoedRequest[];

    expect(request.params).not.toHaveProperty('since_id');
  });

  it('asks X for the avatar and bio when resolving a user by username', async () => {
    const service = createEchoService();

    await expect(service.getUserByUsername('@creator')).resolves.toEqual({
      params: {
        'user.fields': 'public_metrics,profile_image_url,description',
      },
      path: 'users/by/username/creator',
    });
  });

  describe('X Lists', () => {
    function createListService(response: unknown) {
      const get = vi.fn().mockResolvedValue(response);
      const service = new TwitterReadService(
        logger,
        new TwitterResponseMapper(),
        () => ({ v2: { get } }) as unknown as TwitterApi,
      );
      return { get, service };
    }

    const listResponse = {
      data: [
        {
          author_id: 'a-1',
          id: '1850000000000000003',
          lang: 'en',
          text: 'new',
        },
        {
          author_id: 'a-2',
          id: '1850000000000000002',
          referenced_tweets: [{ id: '1', type: 'retweeted' }],
          text: 'RT',
        },
        { author_id: 'a-2', id: '1850000000000000001', text: 'already read' },
      ],
      includes: {
        users: [
          { id: 'a-1', name: 'Ada', username: 'ada' },
          { id: 'a-2', name: 'Bo', username: 'bo' },
        ],
      },
    };

    it('keeps only original posts newer than the last one read, with their own author', async () => {
      const { get, service } = createListService(listResponse);

      const posts = await service.getListTimeline('42', {
        excludeRetweets: true,
        maxResults: 10,
        sinceId: '1850000000000000001',
      });

      expect(get).toHaveBeenCalledWith(
        'lists/42/tweets',
        expect.objectContaining({ max_results: 10 }),
      );
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({
        authorUsername: 'ada',
        id: '1850000000000000003',
        language: 'en',
      });
    });

    it('returns everything the list holds when the caller asks for no filter', async () => {
      const { service } = createListService(listResponse);

      await expect(service.getListTimeline('42')).resolves.toHaveLength(3);
    });

    it('keeps the page size inside what X accepts', async () => {
      const { get, service } = createListService({ data: [] });

      await service.getListTimeline('42', { maxResults: 500 });
      await service.getListTimeline('42', { maxResults: 0 });

      expect(get.mock.calls.map(([, params]) => params.max_results)).toEqual([
        100, 1,
      ]);
    });

    it('reads the list name, or null when X hides the list', async () => {
      const visible = createListService({
        data: { id: '42', name: 'Founders' },
      });
      const hidden = createListService({ errors: [{ title: 'Not Found' }] });

      await expect(visible.service.getListName('42')).resolves.toBe('Founders');
      expect(visible.get).toHaveBeenCalledWith('lists/42');
      await expect(hidden.service.getListName('42')).resolves.toBeNull();
    });
  });

  describe('403 spend-cap classification', () => {
    const spendCapError = () =>
      Object.assign(
        new Error(
          'Request failed with code 403 - Forbidden: Your monthly spend cap has been reached. (see https://api.x.com/2/problems/spend-cap-reached)',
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
      );

    it('tags getTrends 403 spend-cap failures with providerBalance and returns empty trends', async () => {
      const mockLogger = createMockLogger();
      const service = new TwitterReadService(
        mockLogger,
        new TwitterResponseMapper(),
        () =>
          ({
            v2: { get: vi.fn().mockRejectedValue(spendCapError()) },
          }) as unknown as TwitterApi,
      );

      await expect(service.getTrends()).resolves.toEqual([]);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('requires X API credits'),
        expect.objectContaining({
          isRetryable: false,
          name: 'TwitterProviderError',
          providerBalance: {
            failure: 'insufficient-credit',
            provider: 'twitter',
          },
          reason: 'spend_cap_reached',
          statusCode: 403,
        }),
        expect.objectContaining({ code: 403 }),
      );
    });

    it('throws typed TwitterProviderError with providerBalance on getUserTimelineByUsername 403 spend-cap', async () => {
      const mockLogger = createMockLogger();
      const service = new TwitterReadService(
        mockLogger,
        new TwitterResponseMapper(),
        () =>
          ({
            v2: { get: vi.fn().mockRejectedValue(spendCapError()) },
          }) as unknown as TwitterApi,
      );

      await expect(
        service.getUserTimelineByUsername('@creator'),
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
