import { revalidatePublicArticlePages } from '@api/collections/articles/utils/public-article-revalidation.util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const logger = { debug: vi.fn(), warn: vi.fn() };
const resolvePublicHandle = vi.fn();
const input = {
  articleId: 'article-1',
  organizationId: 'org-1',
  versions: [
    { slug: 'old-title', status: 'PUBLISHED' },
    { slug: 'new-title', status: 'PUBLISHED' },
    { slug: 'new-title', status: 'PUBLISHED' },
    { slug: null, status: 'PUBLISHED' },
    { slug: undefined, status: 'PUBLISHED' },
  ],
};

function configured(values: Record<string, string | undefined>) {
  return { get: vi.fn((key: string) => values[key]) };
}

const FULL = {
  GENFEEDAI_PUBLIC_URL: 'https://genfeed.ai/',
  GENFEEDAI_REVALIDATE_TOKEN: 'secret-token',
};

describe('revalidatePublicArticlePages', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
    resolvePublicHandle.mockReset().mockResolvedValue('mantella');
    logger.debug.mockReset();
    logger.warn.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const run = (values: Record<string, string | undefined>) =>
    revalidatePublicArticlePages(
      {
        configService: configured(values) as never,
        logger,
        resolvePublicHandle,
        source: 'ArticlesService',
      },
      input,
    );

  it('asks the website to refresh the profile and the old and new article pages', async () => {
    await run(FULL);

    expect(resolvePublicHandle).toHaveBeenCalledWith('article-1', 'org-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://genfeed.ai/api/revalidate');
    expect(init.method).toBe('POST');
    expect(init.headers['x-revalidate-token']).toBe('secret-token');
    expect(JSON.parse(init.body)).toEqual({
      articleSlugs: ['old-title', 'new-title'],
      handle: 'mantella',
    });
  });

  it.each([
    ['no token', { GENFEEDAI_PUBLIC_URL: 'https://genfeed.ai' }],
    ['no website address', { GENFEEDAI_REVALIDATE_TOKEN: 'secret-token' }],
  ])('does nothing with %s', async (_name, values) => {
    await run(values);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does nothing for an article with no public page', async () => {
    resolvePublicHandle.mockResolvedValue(null);

    await run(FULL);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never throws when the website is down or refuses the call', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    await expect(run(FULL)).resolves.toBeUndefined();

    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    await expect(run(FULL)).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});
