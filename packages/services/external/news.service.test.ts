import { Timeframe } from '@genfeedai/contracts';
import { axiosResponse, installMockHttp } from '@services/__mocks__/http.mock';
import { NewsService } from '@services/external/news.service';
import { describe, expect, it } from 'vitest';

describe('NewsService', () => {
  it("reads the selected brand's radar", async () => {
    const service = new NewsService('token');
    const http = installMockHttp(service);
    const radar = {
      items: [],
      summary: { feedCount: 1, nicheTerms: ['coffee'], totalItems: 0 },
    };
    http.get.mockResolvedValue(axiosResponse(radar));

    await expect(
      service.getRadar({ brandId: 'brand-1', timeframe: Timeframe.H24 }),
    ).resolves.toEqual(radar);
    expect(http.get).toHaveBeenCalledWith('', {
      params: { brandId: 'brand-1', timeframe: Timeframe.H24 },
      signal: undefined,
    });
  });

  it.each([
    ['post', 'draft-posts'],
    ['article', 'draft-articles'],
    ['image', 'draft-images'],
  ] as const)('sends a %s draft to its own route', async (kind, path) => {
    const service = new NewsService('token');
    const http = installMockHttp(service);
    const result = { kind, postId: 'post-1', turboRunId: 'run-1' };
    http.post.mockResolvedValue(axiosResponse(result));
    const request = {
      brandId: 'brand-1',
      requestKey: '5f0d2c1e-3a51-4f7e-9a55-0f8b3b6c0d11',
      title: 'Coffee prices fall',
      url: 'https://example.com/coffee',
    };

    await expect(service.draft(kind, request)).resolves.toEqual(result);
    expect(http.post).toHaveBeenCalledWith(path, request, {
      timeout: 600_000,
    });
  });
});
