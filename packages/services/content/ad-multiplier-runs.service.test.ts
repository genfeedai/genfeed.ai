import type { AdMultiplierSelection } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import {
  axiosResponse,
  collectionDocument,
  installMockHttp,
  type MockHttpInstance,
  resourceDocument,
} from '@services/__mocks__/http.mock';
import { beforeEach, describe, expect, it } from 'vitest';
import { AdMultiplierRunsService } from './ad-multiplier-runs.service';

const SELECTION: AdMultiplierSelection = {
  avatars: [],
  changes: [],
  hasOriginalPerson: true,
  languages: ['es'],
  sourceVideoId: 'video-1',
};

describe('AdMultiplierRunsService', () => {
  let http: MockHttpInstance;
  let service: AdMultiplierRunsService;

  beforeEach(() => {
    service = new AdMultiplierRunsService('token');
    http = installMockHttp(service);
  });

  it('returns the price as the server sends it', async () => {
    const quote = { inputHash: 'hash', model: null, total: 95, versions: [] };
    http.post.mockResolvedValue(axiosResponse(quote));

    await expect(service.quote('brand-1', SELECTION)).resolves.toEqual(quote);
    expect(http.post.mock.calls[0]?.slice(0, 2)).toEqual([
      '/brands/brand-1/ad-multiplier-runs/quote',
      SELECTION,
    ]);
  });

  it('lists the runs of one video', async () => {
    http.get.mockResolvedValue(
      axiosResponse(collectionDocument([{ id: 'run-1', total: 95 }])),
    );

    const runs = await service.list('brand-1', 'video-1');

    expect(runs).toEqual([expect.objectContaining({ id: 'run-1', total: 95 })]);
    expect(http.get.mock.calls[0]?.[1]).toMatchObject({
      params: { sourceVideoId: 'video-1' },
    });
  });

  it('sends the price the person agreed to with a retry', async () => {
    http.post.mockResolvedValue(
      axiosResponse(resourceDocument({ total: 95 }, { id: 'run-1' })),
    );

    await service.retry('brand-1', 'run-1', 'person/1:es', 95);

    expect(http.post.mock.calls[0]?.slice(0, 2)).toEqual([
      '/brands/brand-1/ad-multiplier-runs/run-1/versions/person%2F1%3Aes/retry',
      { credits: 95 },
    ]);
  });
});
