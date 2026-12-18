import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  axiosResponse,
  collectionDocument,
  installMockHttp,
  type MockHttpInstance,
  resourceDocument,
} from '@services/__mocks__/http.mock';
import { TrackedLinksService } from '@services/analytics/tracked-links.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const CONTROLLER_SOURCE = readFileSync(
  resolve(
    __dirname,
    '../../../apps/server/api/src/collections/tracked-links/controllers/tracked-links.controller.ts',
  ),
  'utf8',
);

describe('TrackedLinksService', () => {
  let service: TrackedLinksService;
  let http: MockHttpInstance;

  beforeEach(() => {
    service = new TrackedLinksService('token');
    http = installMockHttp(service);
  });

  it('reads a page of links with the page count', async () => {
    http.get.mockResolvedValue(
      axiosResponse(
        collectionDocument([{ id: 'link-1', shortCode: 'abc' }], {
          pagination: { limit: 20, page: 2, pages: 3, total: 41 },
        }),
      ),
    );

    const page = await service.listLinks({ brandId: 'brand-1', page: 2 });

    expect(http.get).toHaveBeenCalledWith('links', {
      params: { brandId: 'brand-1', page: 2 },
      signal: undefined,
    });
    expect(page).toMatchObject({
      links: [{ id: 'link-1', shortCode: 'abc' }],
      total: 41,
      totalPages: 3,
    });
  });

  it('creates a link and returns it', async () => {
    http.post.mockResolvedValue(
      axiosResponse(
        resourceDocument({ id: 'link-1', shortUrl: 'https://s.test/abc' }),
      ),
    );

    await expect(
      service.createLink({ url: 'https://example.com' }),
    ).resolves.toMatchObject({ shortUrl: 'https://s.test/abc' });
    expect(http.post).toHaveBeenCalledWith('links', {
      url: 'https://example.com',
    });
  });

  it('pauses a link', async () => {
    http.patch.mockResolvedValue(
      axiosResponse(resourceDocument({ id: 'link-1', isActive: false })),
    );

    await expect(service.setLinkActive('link-1', false)).resolves.toMatchObject(
      { isActive: false },
    );
    expect(http.patch).toHaveBeenCalledWith('links/link-1', {
      isActive: false,
    });
  });

  it('reads click results as they are sent', async () => {
    const results = { totals: { clicks: 3, uniqueClicks: 2 } };
    http.get.mockResolvedValue(axiosResponse(results));

    await expect(service.getResults({ postId: 'post-1' })).resolves.toEqual(
      results,
    );
    expect(http.get).toHaveBeenCalledWith('results', {
      params: { postId: 'post-1' },
      signal: undefined,
    });
  });

  it.each([
    "@Controller('tracking')",
    "@Get('links')",
    "@Post('links')",
    "@Patch('links/:id')",
    "@Get('results')",
  ])('calls a route the API registers: %s', (route) => {
    expect(CONTROLLER_SOURCE).toContain(route);
  });
});
