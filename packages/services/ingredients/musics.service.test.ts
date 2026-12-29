import { resourceDocument } from '@services/__mocks__/http.mock';
import { installFakeHttpRoutes } from '@services/__mocks__/http-routes.fake';
import { MusicsService } from '@services/ingredients/musics.service';
import { describe, expect, it } from 'vitest';

describe('MusicsService', () => {
  it('returns the track that a request creates', async () => {
    const service = new MusicsService('musics-token');
    installFakeHttpRoutes(service, {
      'POST ': resourceDocument({ text: 'Theme' }, { id: 'music-1' }),
    });

    expect(await service.post({ text: 'Theme' })).toMatchObject({
      id: 'music-1',
      text: 'Theme',
    });
  });
});
